import { json } from "@sveltejs/kit";
import type { Handle } from "@sveltejs/kit";
import { building } from "$app/environment";
import { sessionFromCookies, clearSessionCookie } from "#lib/server/auth";
import { registerCacheEnv } from "#lib/server/cache";
import { checkDevice, MAX_DEVICES } from "#lib/server/devices";
import { readSubscription } from "#lib/server/subscriptions";

const DEVICE_COOKIE = "cb_device";
const DEVICE_COOKIE_MS = 365 * 86_400_000;
const DEVICE_LIMIT_PATH = "/auth/device-limit";

/** API routes answer with JSON rather than the friendly limit page. */
function isApiRequest(path: string): boolean {
  return path.startsWith("/api/");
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
  "/analytics",
  "/paper",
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
  if (!building && event.request.method === "GET") {
    const path = event.url.pathname.replace(/\/+$/, "") || "/";
    const dataAsset = path.endsWith("/__data.json");
    const pageAsset = STATIC_APP_PAGES.has(path);
    if ((pageAsset || dataAsset) && !event.url.search) {
      const signedIn = (event.request.headers.get("cookie") ?? "").includes(
        "cb_session=",
      );
      if (!signedIn) {
        try {
          const assets = (
            event.platform as unknown as
              | {
                  env?: {
                    ASSETS?: { fetch: (request: Request) => Promise<Response> };
                  };
                }
              | undefined
          )?.env?.ASSETS;
          if (assets) return assets.fetch(event.request);
        } catch {
          /* local dev: fall through to the SvelteKit renderer */
        }
      }
    }
  }

  event.locals.user = sessionFromCookies(event.cookies);
  event.locals.subscription = null;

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

    // Subscription state rides along for every signed-in render.
    event.locals.subscription = await readSubscription(user.email).catch(
      () => null,
    );

    // Login-sharing guard: one account opens on at most MAX_DEVICES devices
    // at once. The first two browsers to sign in register themselves; a third
    // gets a clear page (or a 403 on API routes) instead of a shared feed.
    if (
      event.request.method === "GET" &&
      !event.url.pathname.startsWith("/auth/")
    ) {
      try {
        const outcome = await checkDevice({
          email: user.email,
          deviceId,
          userAgent: event.request.headers.get("user-agent"),
          sessionExpiresAt: user.exp,
        });
        if (outcome.outcome === "limit_reached") {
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

  // Bind the Cloudflare R2 bucket (bulk data plane) for this request when
  // running on Workers/Pages. Pre-rendered routes expose no platform bindings —
  // the adapter throws for any platform.env access there, so it is guarded.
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

  const response = await resolve(event);
  response.headers.set("X-Content-Type-Options", "nosniff");
  response.headers.set("Referrer-Policy", "strict-origin-when-cross-origin");
  response.headers.set(
    "Permissions-Policy",
    "camera=(), microphone=(), geolocation=()",
  );
  response.headers.set("X-Frame-Options", "SAMEORIGIN");
  return response;
};
