import { json } from "@sveltejs/kit";
import type { RequestHandler } from "./$types";
import { walletConfigured, walletBalance } from "#lib/server/ewinWallet";
import {
  checkoutWithWallet,
  readSubscription,
  writeSubscription,
  planByInterval,
  WEEKLY_PLAN_ID,
  MONTHLY_PLAN_ID,
} from "#lib/server/subscriptions";
import { deviceSummary } from "#lib/server/devices";
import { SUBSCRIPTION_PLANS } from "#lib/data/catalog";

export const prerender = false;

/**
 * E-WIN central wallet billing.
 *
 *   GET    → subscription status, wallet configuration and live balance
 *   POST   → charge the central wallet and activate the plan
 *   DELETE → cancel a still-active plan at period end
 *
 * Every charge debits the subscriber's wallet on the E-WIN hub; this app never
 * stores a card or holds a balance. The subject handed to the hub is the
 * CaveBettor account email, which the hub resolves through its
 * platform-account link.
 */
function subjectOf(email: string): string {
  return email.trim().toLowerCase();
}

export const GET: RequestHandler = async ({ locals }) => {
  const user = locals.user;
  const subscription = user?.email ? await readSubscription(user.email) : null;
  const devices = user?.email
    ? await deviceSummary(user.email)
    : { active: 0, max: 2, devices: [] };

  let balance = null;
  let balanceError: string | null = null;
  if (user?.email && walletConfigured()) {
    const result = await walletBalance(subjectOf(user.email));
    if (result.ok) {
      balance = {
        availableNgn: ((result.data?.availableKobo as number) ?? 0) / 100,
        currency: (result.data?.currency as string) ?? "NGN",
      };
    } else {
      balanceError = result.message ?? null;
    }
  }

  return json({
    walletConfigured: walletConfigured(),
    plans: SUBSCRIPTION_PLANS.filter(
      (plan) => plan.interval === "week" || plan.interval === "month",
    ),
    subscription: subscription
      ? {
          planId: subscription.planId,
          planName: subscription.planName,
          interval: subscription.interval,
          priceNgn: subscription.priceNgn,
          status: subscription.status,
          startedAt: subscription.startedAt,
          expiresAt: subscription.expiresAt,
          receipt: subscription.receipt ?? null,
        }
      : null,
    devices,
    balance,
    balanceError,
  });
};

export const POST: RequestHandler = async ({ request, locals }) => {
  const user = locals.user;
  if (!user?.email) {
    return json(
      {
        ok: false,
        message:
          "Sign in first — subscription charges are made from your E-WIN central wallet.",
      },
      { status: 401 },
    );
  }
  const body = await request.json().catch(() => ({}));
  const interval =
    body?.interval === "week"
      ? "week"
      : body?.interval === "month"
        ? "month"
        : null;
  if (!interval) {
    return json(
      {
        ok: false,
        message:
          'Choose a plan: "week" (₦1,000 / 7 days) or "month" (₦3,000 / 30 days).',
      },
      { status: 400 },
    );
  }

  const outcome = await checkoutWithWallet({ email: user.email, interval });
  return json(
    {
      ok: outcome.ok,
      stage: outcome.stage,
      message: outcome.message,
      guidance: outcome.guidance ?? null,
      subscription: outcome.subscription
        ? {
            planId: outcome.subscription.planId,
            planName: outcome.subscription.planName,
            interval: outcome.subscription.interval,
            priceNgn: outcome.subscription.priceNgn,
            status: outcome.subscription.status,
            expiresAt: outcome.subscription.expiresAt,
            receipt: outcome.subscription.receipt ?? null,
          }
        : null,
    },
    { status: outcome.ok ? 200 : 400 },
  );
};

export const DELETE: RequestHandler = async ({ locals }) => {
  const user = locals.user;
  if (!user?.email)
    return json({ ok: false, message: "Sign in first." }, { status: 401 });
  const record = await readSubscription(user.email);
  if (!record || record.status !== "active") {
    return json(
      { ok: false, message: "No active subscription to cancel." },
      { status: 404 },
    );
  }
  // Cancellation keeps access until the paid period ends; the record simply
  // will not be extended again.
  await writeSubscription({ ...record, status: "cancelled" });
  return json({
    ok: true,
    message: `${record.planName} cancelled — access continues until ${new Date(record.expiresAt).toLocaleDateString("en-NG")}.`,
  });
};

// Keep the plan-id constants reachable for tests without breaking the
// route-module export contract.
export const _planIds = { WEEKLY_PLAN_ID, MONTHLY_PLAN_ID, planByInterval };
