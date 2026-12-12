import { createHash } from "node:crypto";
import { json } from "@sveltejs/kit";
import type { Handle } from '@sveltejs/kit/hooks';
import { building } from "$app/env";
import { sessionFromCookies, clearSessionCookie } from "#lib/server/auth";
import { registerCacheEnv } from "#lib/server/cache";
import { checkDevice, MAX_DEVICES } from "#lib/server/devices";
import { readSubscription } from "#lib/server/subscriptions";
import { revalidateFeed } from "#lib/server/feed";

const DEVICE_COOKIE = "cb_device";
const DEVICE_COOKIE_MS = 365 * 86_400_000;
const DEVICE_LIMIT_PATH = "/auth/device-limit";

/** API routes answer with JSON rather than the friendly limit page. */
function isApiRequest(path: string): boolean {
  return path.startsWith("/api/");
}

/**
 * Short-lived in-process memo for per-request state.
 *
 * The device registry and subscription record used to be read from R2 on
 * every signed-in page view — two round trips of latency per navigation.
 * A 30-second process memo keeps enforcement (a third device is still caught
 * the moment it signs in) while repeat navigation skips the data plane
 * entirely.
 */
const requestMemo = new Map<string, { at: number; value: unknown }>();
const MEMO_TTL_MS = 30_000;

function memoGet<T>(key: string): T | undefined {
  const hit = requestMemo.get(key);
  if (!hit) return undefined;
  if (Date.now() - hit.at > MEMO_TTL_MS) {
    requestMemo.delete(key);
    return undefined;
  }
  return hit.value as T;
}

function memoSet(key: string, value: unknown): void {
  if (requestMemo.size > 200) requestMemo.clear();
  requestMemo.set(key, { at: Date.now(), value });
}

/** App pages that are emitted as static HTML at build time. */
const STATIC_APP_PAGES = new Set([
  "/dashboard",
  "/predictions",
  "/fixtures",
  "/live",
  "/odds",
  "/models",
  "/scrapers",
  "/workspace",
  "/sports",
  "/betslip",
  "/settings",
]);

/**
 * Request hook.
 *
 * Provider collection deliberately does NOT happen here. Running a budgeted
 * collection inside a page request burned the isolate's CPU allowance and
 * turned ordinary navigation into 503s, so collection is owned exclusively by
 * the scheduled worker (`workers/collect-cron.ts` → /api/providers/refresh).
 * A page render now costs one in-isolate memo read, not a provider call.
 */
export const handle: Handle = async ({ event, resolve }) => {
  // Static-first app shell: an anonymous navigation with no query string is
  // served straight from the asset binding. A query string (sport filters,
  // pagination, value mode) or a signed-in session needs the live server load,
  // so it falls through to SvelteKit. `__data.json` follows the same rule for
  // client-side navigation.
  const path = event.url.pathname.replace(/\/+$/, "") || "/";
  const dataAsset = path.endsWith("/__data.json");
  event.locals.user = sessionFromCookies(event.cookies);
  event.locals.subscription = null;

  // Bind the Cloudflare R2 bucket (bulk data plane) FIRST, before anything
  // reads the cache (feed revalidation below included). Pre-rendered routes
  // expose no platform bindings — the adapter throws for any platform.env
  // access there, so it is guarded. The cache layer also resolves the
  // binding from `cloudflare:workers` env as a fallback.
  try {
    const platform = (
      event as unknown as { platform?: { env?: Record<string, unknown> } }
    ).platform;
    const env = platform?.env;
    if (env) {
      const bucket = env.CAVEBETTOR_DATA ?? env.DATA ?? env.R2_BUCKET;
      if (bucket) registerCacheEnv({ R2: bucket as never });
    }
  } catch {
    /* pre-rendered route — no Cloudflare bindings available */
  }

  // Feed freshness. The provider window is refreshed after the response, on
  // `waitUntil`, at most once per floor and only while the daily budget ledger
  // still allows the call. Collection never runs inline, so navigation latency
  // and the isolate's request CPU stay untouched.
  if (!building && event.request.method === "GET") {
    const schedule = (
      event as unknown as {
        platform?: { context?: { waitUntil?: (promise: Promise<unknown>) => void } };
      }
    ).platform?.context?.waitUntil;
    if (schedule) {
      try {
        schedule(Promise.resolve(revalidateFeed(schedule)).catch(() => false));
      } catch {
        /* feed freshness is best effort — never fail a page for it */
      }
    }
  }

  // A stable per-browser device id lets the account registry tell "the
  // subscriber's second device" from "a friend they shared the password with".
  let deviceId = event.cookies.get(DEVICE_COOKIE);
  if (!deviceId) {
    deviceId = crypto.randomUUID();
    event.cookies.set(DEVICE_COOKIE, deviceId, {
      path: "/",
      httpOnly: true,
      sameSite: "lax",
      secure: event.url.protocol === "https:",
      maxAge: DEVICE_COOKIE_MS / 1000,
    });
  }

  if (event.locals.user) {
    const user = event.locals.user;

    // Subscription state rides along for every signed-in render (memoised 30s).
    const subKey = `sub:${user.email.toLowerCase()}`;
    const cachedSub = memoGet<App.Locals["subscription"]>(subKey);
    if (cachedSub !== undefined) {
      event.locals.subscription = cachedSub;
    } else {
      event.locals.subscription = await readSubscription(user.email).catch(
        () => null,
      );
      memoSet(subKey, event.locals.subscription);
    }

    // Login-sharing guard: one account opens on at most MAX_DEVICES devices
    // at once. The first two browsers to sign in register themselves; a third
    // gets a clear page (or a 403 on API routes) instead of a shared feed.
    if (
      event.request.method === "GET" &&
      !event.url.pathname.startsWith("/auth/")
    ) {
      try {
        // Skip the registry round trip when this device was already accepted
        // in the last 30 seconds.
        const deviceKey = `dev:${user.email.toLowerCase()}:${deviceId}`;
        let outcome: string | undefined = memoGet<string>(deviceKey);
        if (outcome === undefined) {
          const check = await checkDevice({
            email: user.email,
            deviceId,
            userAgent: event.request.headers.get("user-agent"),
            sessionExpiresAt: user.exp,
          });
          outcome = check.outcome;
          memoSet(deviceKey, outcome);
        }
        if (outcome === "limit_reached") {
          if (isApiRequest(event.url.pathname)) {
            return json(
              {
                ok: false,
                code: "device_limit",
                message: `This account is already open on ${MAX_DEVICES} devices. Sign out on one of them to continue here.`,
              },
              { status: 403 },
            );
          }
          clearSessionCookie(event.cookies);
          const target = new URL(DEVICE_LIMIT_PATH, event.url.origin);
          target.searchParams.set(
            "next",
            event.url.pathname + event.url.search,
          );
          return new Response(null, {
            status: 303,
            headers: { location: target.toString() },
          });
        }
      } catch {
        /* device registry unavailable (e.g. local pre-render) — allow the request */
      }
    }
  }

  // ── Response cache for the data-heavy boards ──────────────────────────
  // Full-page HTML and __data.json for the app boards are identical for the
  // same filters — no board load reads the viewer (the shell is user-free by
  // design) — and their server render costs hundreds of milliseconds of CPU,
  // exactly the budget a Workers invocation does not have to spare. Every
  // repeat navigation within the TTL is served from the edge cache: instant
  // on screen and zero CPU in the isolate. Board responses therefore SHARE
  // one cache key across all viewers (a per-viewer key meant every signed-in
  // user paid a cold compute, and cold computes are what breach the CPU
  // allowance into Cloudflare 1102 / 503s). The two exceptions stay
  // per-viewer: /settings (personal referral data) and any non-board
  // __data.json. Admin routes are never cached here at all, so a cached
  // response can never bypass the super_admin guard in the page load.
  // Set-Cookie, redirects and error responses are never cached, so a cold
  // failure cannot stick and session/device cookies stay per-browser.
  const CACHEABLE_PATHS = new Set(STATIC_APP_PAGES);
  const cacheable =
    !building &&
    event.request.method === "GET" &&
    !event.url.pathname.startsWith("/auth/") &&
    !event.url.pathname.startsWith("/admin") &&
    (CACHEABLE_PATHS.has(path) || dataAsset);
  if (cacheable) {
    const boardPath = path.replace(/\/__data\.json$/, "");
    const sharedBoard = CACHEABLE_PATHS.has(boardPath) && boardPath !== "/settings";
    const userHash = sharedBoard
      ? "shared"
      : event.locals.user
        ? createHash("sha256").update(event.locals.user.email.toLowerCase()).digest("hex").slice(0, 12)
        : "anon";
    // Sanitised key: the Cache API wants a well-formed URL; non-URL-safe
    // characters (like a bare "|" separator) can make put() fail silently.
    // Only the path+query portion is rewritten — the origin keeps its scheme.
    const rawKey = `${event.url.pathname}${event.url.search}~${userHash}`.replace(/[^a-zA-Z0-9._~/=-]/g, '_');
    const cacheKey = new Request(`${event.url.origin}${rawKey}`);
    try {
      const edgeCache = (globalThis as unknown as { caches?: { default: { match: (r: Request) => Promise<Response | undefined> } } }).caches?.default;
      if (edgeCache) {
        const hit = await edgeCache.match(cacheKey);
        if (hit) return hit;
      }
    } catch {
      /* cache unavailable (local dev) — compute as usual */
    }

    const response = await resolve(event);
    response.headers.set("X-Content-Type-Options", "nosniff");
    response.headers.set("Referrer-Policy", "strict-origin-when-cross-origin");
    response.headers.set("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
    response.headers.set("X-Frame-Options", "SAMEORIGIN");
    // The adapter transparently stores every cacheable response in
    // caches.default keyed on the URL — across users. Board responses are
    // shared through our own TTL cache instead, so anything the browser
    // receives is explicitly non-cacheable to keep that path off.
    response.headers.set("Cache-Control", "private, no-store");

    if (
      response.status === 200 &&
      !response.headers.has("Set-Cookie") &&
      !response.headers.has("Location")
    ) {
      try {
        const edgeCache = (globalThis as unknown as { caches?: { default: { put: (r: Request, res: Response) => Promise<void> } } }).caches?.default;
        const waitUntil = (
          event as unknown as { platform?: { context?: { waitUntil?: (p: Promise<unknown>) => void } } }
        ).platform?.context?.waitUntil;
        if (edgeCache && waitUntil) {
          const stored = new Response(response.clone().body, {
            status: 200,
            headers: new Headers({
              "content-type": response.headers.get("content-type") ?? "text/html; charset=utf-8",
              "cache-control": "public, max-age=300, stale-while-revalidate=300"
            })
          });
          waitUntil(edgeCache.put(cacheKey, stored));
        }
      } catch {
        /* cache unavailable — the response still goes out normally */
      }
    }
    return response;
  }

  const response = await resolve(event);
  response.headers.set("X-Content-Type-Options", "nosniff");
  response.headers.set("Referrer-Policy", "strict-origin-when-cross-origin");
  response.headers.set(
    "Permissions-Policy",
    "camera=(), microphone=(), geolocation=()",
  );
  response.headers.set("X-Frame-Options", "SAMEORIGIN");
  response.headers.set("Cache-Control", "private, no-store");
  return response;
};
