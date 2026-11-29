/**
 * E-WIN central wallet client.
 *
 * CaveBettor never holds a balance of its own: every subscription charge is
 * debited from the subscriber's wallet on the E-WIN hub, through the hub's
 * authenticated platform bridge (`POST {EWIN_CONVEX_SITE_URL}/wallet/v1`).
 *
 * The bridge contract (see the hub's `convex/http.ts` + `convex/payg.ts`):
 *   body  = { version: 1, platformId: 'cavebettor', ...operation args }
 *   auth  = X-Ewin-Timestamp (13-digit ms) and
 *           X-Ewin-Signature = hex(HMAC-SHA256(secret, `${timestamp}.${body}`))
 *   secret = EWIN_WALLET_KEY_CAVEBETTOR, registered on the hub for this
 *           platform alongside a verified harmonization record.
 *
 * Operations map 1:1 to the hub bridge:
 *   heartbeat                 → platform alive / harmonization check
 *   balance                   → { availableKobo, currency, limitKobo }
 *   quote   { actionKey }     → priced quote the user can settle
 *   hold    { quoteId }       → debit the wallet against the quote (the receipt)
 *   refund  { quoteId }       → return a settled charge
 *
 * The hub collapses every business failure (unlinked account, unendorsed
 * agreement, paused platform…) into a single HTTP 400, so the client reports
 * it as `bridge_rejected` and the UI explains the resolution steps.
 */
import { env as privateEnv } from "$env/dynamic/private";

export type WalletOperation =
  "heartbeat" | "balance" | "quote" | "hold" | "release" | "refund";

export interface WalletResult<T = Record<string, unknown>> {
  ok: boolean;
  operation: WalletOperation;
  reason?: "not_configured" | "bridge_rejected" | "unavailable";
  message?: string;
  data?: T;
}

const encoder = new TextEncoder();

function toHex(bytes: Uint8Array): string {
  let out = "";
  for (const byte of bytes) out += byte.toString(16).padStart(2, "0");
  return out;
}

export function walletSiteUrl(): string {
  return (
    privateEnv.EWIN_CONVEX_SITE_URL ||
    process.env.EWIN_CONVEX_SITE_URL ||
    ""
  ).replace(/\/$/, "");
}

export function walletKey(): string {
  return (
    privateEnv.EWIN_WALLET_KEY_CAVEBETTOR ||
    process.env.EWIN_WALLET_KEY_CAVEBETTOR ||
    ""
  );
}

/** True when the hub bridge URL and this platform's signing key are set. */
export function walletConfigured(): boolean {
  return Boolean(walletSiteUrl() && walletKey());
}

async function sign(timestamp: string, body: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(walletKey()),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const mac = await crypto.subtle.sign(
    "HMAC",
    key,
    encoder.encode(`${timestamp}.${body}`),
  );
  return toHex(new Uint8Array(mac));
}

/**
 * Call one wallet operation. Idempotency keys follow the hub's `[A-Za-z0-9_.:-]{8,150}`
 * rule; the caller supplies a stable one so retries never double-charge.
 */
export async function walletCall(
  operation: WalletOperation,
  subject: string,
  args: Partial<{
    key: string;
    actionKey: string;
    quoteId: string;
    resultId: string;
  }> = {},
): Promise<WalletResult> {
  if (!walletConfigured()) {
    return {
      ok: false,
      operation,
      reason: "not_configured",
      message:
        "The E-WIN wallet bridge is not configured for this platform yet (EWIN_WALLET_KEY_CAVEBETTOR + EWIN_CONVEX_SITE_URL).",
    };
  }
  const payload: Record<string, unknown> = {
    version: 1,
    platformId: "cavebettor",
    subject,
    operation,
    ...args,
  };
  const body = JSON.stringify(payload);
  const timestamp = String(Date.now());
  try {
    const signature = await sign(timestamp, body);
    const res = await fetch(`${walletSiteUrl()}/wallet/v1`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-ewin-timestamp": timestamp,
        "x-ewin-signature": signature,
      },
      body,
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) {
      // The hub masks business failures (unlinked account, unendorsed
      // agreement, paused platform) behind one generic 400.
      const rejected = res.status === 400;
      const unauthorised = res.status === 401;
      return {
        ok: false,
        operation,
        reason: rejected ? "bridge_rejected" : "unavailable",
        message: unauthorised
          ? "The wallet bridge rejected this platform signature — the EWIN_WALLET_KEY_CAVEBETTOR secret on the hub does not match this app."
          : rejected
            ? "The E-WIN central wallet declined the request. The usual causes: the central account is not linked to CaveBettor on the hub, the Naira wallet agreement is not endorsed, or the platform is pending harmonization."
            : `The E-WIN wallet bridge is unavailable (HTTP ${res.status}).`,
      };
    }
    const data = (await res.json()) as Record<string, unknown>;
    return { ok: true, operation, data };
  } catch (error) {
    return {
      ok: false,
      operation,
      reason: "unavailable",
      message:
        error instanceof Error ? error.message : "Wallet bridge call failed.",
    };
  }
}

export interface WalletBalance {
  availableKobo: number;
  currency: string;
  limitKobo?: number;
}

/** Balance of the linked central wallet, in kobo. */
export async function walletBalance(
  subject: string,
): Promise<WalletResult<WalletBalance>> {
  return (await walletCall("balance", subject, {
    key: `balance:${subject.slice(0, 80)}`,
  })) as unknown as WalletResult<WalletBalance>;
}

export interface WalletQuote {
  quoteId: string;
  platformFeeKobo: number;
  serviceFeeKobo: number;
  totalKobo: number;
  balanceKobo: number;
  balanceAfterKobo: number;
  expiresAt: number;
  actionKey: string;
}

/** Price one action against the hub catalogue. */
export async function walletQuote(
  subject: string,
  actionKey: string,
): Promise<WalletResult<WalletQuote>> {
  const key = `quote:${subject.slice(0, 60)}:${actionKey}:${Math.floor(Date.now() / 60_000)}`;
  return (await walletCall("quote", subject, {
    key,
    actionKey,
  })) as unknown as WalletResult<WalletQuote>;
}

/** Debit the wallet for an accepted quote; the receipt is the quote id. */
export async function walletHold(
  subject: string,
  quoteId: string,
): Promise<WalletResult> {
  return walletCall("hold", subject, {
    key: `hold:${subject.slice(0, 60)}:${quoteId}`,
    quoteId,
  });
}

/** Return a settled charge (used when activation failed after a debit). */
export async function walletRefund(
  subject: string,
  quoteId: string,
): Promise<WalletResult> {
  return walletCall("refund", subject, {
    key: `refund:${subject.slice(0, 60)}:${quoteId}`,
    quoteId,
  });
}
