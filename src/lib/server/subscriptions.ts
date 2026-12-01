/**
 * Subscriptions, billed from the E-WIN central wallet.
 *
 * Plans and prices live in one place (`SUBSCRIPTION_PLANS` in the catalogue)
 * and the wallet charge is validated against them, so the hub catalogue and
 * this app can never silently disagree about what a plan costs.
 *
 * A subscription is a small JSON record in the data plane keyed by a salted
 * hash of the email — the same storage model as accounts. The hub wallet
 * receipt (the settled quote id) is kept on the record, so every charge is
 * traceable back to the hub ledger.
 */
import { createHash, randomBytes } from "node:crypto";
import { readCache, writeCache } from "#lib/server/cache";
import { SUBSCRIPTION_PLANS } from "#lib/data/catalog";
import type { SubscriptionPlan } from "#lib/types";
import { walletQuote, walletHold, walletRefund } from "./ewinWallet";
import { creditReferralCommission } from "./referrals";

export type PlanInterval = "week" | "month";

export const WEEKLY_PLAN_ID = "pro-weekly";
export const MONTHLY_PLAN_ID = "pro";

export interface SubscriptionRecord {
  email: string;
  planId: string;
  planName: string;
  interval: PlanInterval;
  priceNgn: number;
  status: "active" | "expired" | "cancelled";
  startedAt: number;
  expiresAt: number;
  source: "ewin-wallet" | "paystack" | "grant";
  receipt?: string;
  history: {
    at: number;
    amountNgn: number;
    interval: PlanInterval;
    receipt?: string;
    source: string;
  }[];
}

const RECORD_TTL = 400 * 86_400_000;

function emailHash(email: string): string {
  const salt =
    process.env.CAVEBETTOR_SYNC_SECRET ||
    process.env.SESSION_SECRET ||
    "cavebettor";
  return createHash("sha256")
    .update(`${salt}:${email.trim().toLowerCase()}`)
    .digest("hex")
    .slice(0, 32);
}

function recordKey(email: string): string {
  return `subscriptions/${emailHash(email)}`;
}

export function planById(id: string): SubscriptionPlan | undefined {
  return SUBSCRIPTION_PLANS.find((plan) => plan.id === id);
}

export function planByInterval(interval: PlanInterval): SubscriptionPlan {
  const plan =
    interval === "week" ? planById(WEEKLY_PLAN_ID) : planById(MONTHLY_PLAN_ID);
  if (!plan)
    throw new Error(`No subscription plan for interval "${interval}".`);
  return plan;
}

/** Hub catalogue action key for a plan interval. */
export function planActionKey(interval: PlanInterval): string {
  return interval === "week" ? "plan.weekly" : "plan.monthly";
}

function durationMs(interval: PlanInterval): number {
  return interval === "week" ? 7 * 86_400_000 : 30 * 86_400_000;
}

export async function readSubscription(
  email: string,
): Promise<SubscriptionRecord | null> {
  const hit = await readCache<SubscriptionRecord>(recordKey(email), true);
  const record = hit?.value ?? null;
  if (!record) return null;
  if (record.status === "active" && record.expiresAt <= Date.now()) {
    const expired: SubscriptionRecord = { ...record, status: "expired" };
    await writeCache(recordKey(email), expired, RECORD_TTL, "ewin-wallet");
    return expired;
  }
  return record;
}

export async function writeSubscription(
  record: SubscriptionRecord,
): Promise<void> {
  await writeCache(recordKey(email(record)), record, RECORD_TTL, record.source);
}

const email = (record: SubscriptionRecord) => record.email;

/** Simple grant used by the admin console and the owner account. */
export async function grantSubscription(
  email: string,
  interval: PlanInterval,
  source = "grant",
  receipt?: string,
): Promise<SubscriptionRecord> {
  const plan = planByInterval(interval);
  const now = Date.now();
  const previous = await readSubscription(email);
  const startsAt =
    previous && previous.status === "active" && previous.expiresAt > now
      ? previous.expiresAt
      : now;
  const record: SubscriptionRecord = {
    email,
    planId: plan.id,
    planName: plan.name,
    interval,
    priceNgn: plan.priceNgn,
    status: "active",
    startedAt: previous?.startedAt ?? startsAt,
    expiresAt: startsAt + durationMs(interval),
    source: source as SubscriptionRecord["source"],
    receipt,
    history: [
      ...(previous?.history ?? []),
      { at: now, amountNgn: 0, interval, source },
    ],
  };
  await writeSubscription(record);
  return record;
}

export interface CheckoutOutcome {
  ok: boolean;
  stage: "quote" | "hold" | "activated";
  message: string;
  subscription?: SubscriptionRecord;
  /** Present on wallet failures that the user resolves on the hub. */
  guidance?: string[];
}

/**
 * Charge the E-WIN central wallet and extend the plan.
 *
 * Flow mirrors the hub bridge: quote → hold → activate. If activation writing
 * fails after the debit, the charge is refunded so the subscriber never pays
 * for a plan they did not receive.
 */
export async function checkoutWithWallet(input: {
  email: string;
  interval: PlanInterval;
}): Promise<CheckoutOutcome> {
  const plan = planByInterval(input.interval);
  const expectedKobo = plan.priceNgn * 100;

  const quote = await walletQuote(input.email, planActionKey(input.interval));
  if (!quote.ok) {
    return {
      ok: false,
      stage: "quote",
      message: quote.message ?? "The central wallet could not price this plan.",
      guidance: walletGuidance(quote.reason),
    };
  }
  const totalKobo = quote.data?.totalKobo;
  if (typeof totalKobo !== "number" || totalKobo !== expectedKobo) {
    return {
      ok: false,
      stage: "quote",
      message: `The hub priced ${plan.name} at ${totalKobo ? `₦${(totalKobo / 100).toLocaleString()}` : "an unknown amount"}, but this app sells it at ₦${plan.priceNgn.toLocaleString()}. The hub catalogue needs the ${planActionKey(input.interval)} action updated to ${expectedKobo} kobo before checkout can proceed.`,
    };
  }
  const quoteId = quote.data?.quoteId;
  if (!quoteId)
    return {
      ok: false,
      stage: "quote",
      message: "The hub returned no quote id.",
    };

  const hold = await walletHold(input.email, String(quoteId));
  if (!hold.ok) {
    return {
      ok: false,
      stage: "hold",
      message: hold.message ?? "The wallet debit failed.",
      guidance: walletGuidance(hold.reason),
    };
  }

  try {
    const record = await grantSubscription(
      input.email,
      input.interval,
      "ewin-wallet",
      String(quoteId),
    );
    // Referral compensation: 25% of every naira paid goes to the payer's
    // referrer, continuously — every charge (weekly or monthly renewal)
    // credits their earnings wallet automatically. Best-effort: a referral
    // bookkeeping failure must never fail a paid checkout.
    try {
      await creditReferralCommission(
        input.email,
        expectedKobo,
        String(quoteId),
        plan.id,
      );
    } catch {
      /* referral credit is non-critical path */
    }
    return {
      ok: true,
      stage: "activated",
      message: `${plan.name} activated — ₦${plan.priceNgn.toLocaleString()} deducted from the E-WIN central wallet.`,
      subscription: record,
    };
  } catch (error) {
    await walletRefund(input.email, String(quoteId));
    return {
      ok: false,
      stage: "hold",
      message: `Activation failed after the wallet debit (${error instanceof Error ? error.message : "unknown error"}); the charge was refunded to the central wallet.`,
    };
  }
}

/** Human steps for the hub-side causes behind a bridge rejection. */
function walletGuidance(reason?: string): string[] {
  if (reason === "not_configured") {
    return [
      "Set EWIN_CONVEX_SITE_URL and EWIN_WALLET_KEY_CAVEBETTOR on this app.",
      "Register the matching key on the hub for the cavebettor platform.",
    ];
  }
  return [
    "Open the E-WIN central app and link your account to CaveBettor (platform link).",
    "Endorse the Naira wallet agreement in your E-WIN wallet, if you have not yet.",
    "Make sure the wallet has enough balance for the plan price.",
    "If the platform is still pending verification, harmonization must complete on the hub first.",
  ];
}

/** Random device identifier, created once per browser. */
export function newDeviceId(): string {
  return randomBytes(16).toString("hex");
}
