import { json } from "@sveltejs/kit";
import type { RequestHandler } from "./$types";
import { planByInterval, type PlanInterval } from "#lib/server/subscriptions";

export const prerender = false;

/**
 * Fallback card checkout via Paystack.
 *
 * The primary rail is the E-WIN central wallet (`/api/billing/wallet`); this
 * endpoint exists for subscribers who want to pay by card. Prices come from
 * the shared plan registry: ₦1,000 weekly / ₦3,000 monthly.
 * Without PAYSTACK_SECRET_KEY the endpoint reports card billing as unavailable
 * and points at the E-WIN central wallet, which never needs a card.
 */
export const POST: RequestHandler = async ({ request, locals }) => {
  const body = await request.json().catch(() => ({}));
  // Paystack needs a real receipt address: the signed-in viewer, then the
  // form value, and never an invented mailbox.
  const email =
    locals.user?.email ??
    (typeof body?.email === "string" && body.email.includes("@") ? body.email : "");
  if (!email) {
    return json(
      {
        ok: false,
        mode: "email-required",
        message: "Sign in, or enter the email address that should receive the receipt.",
      },
      { status: 401 },
    );
  }
  const interval: PlanInterval = body?.interval === "week" ? "week" : "month";
  const plan = planByInterval(interval);
  const planName =
    interval === "week" ? "CaveBettor Pro · Weekly" : "CaveBettor Pro";
  const amountNgn = plan.priceNgn;
  const secret = process.env.PAYSTACK_SECRET_KEY;

  if (!secret) {
    return json(
      {
        ok: false,
        mode: "wallet-only",
        message:
          "Card checkout is not enabled on this deployment. Pay from the E-WIN central wallet instead.",
        plan: planName,
        amountNgn,
        interval,
        next: "Open Settings → Subscription and choose “Pay with E-WIN wallet”.",
      },
      { status: 503 },
    );
  }

  try {
    const res = await fetch("https://api.paystack.co/transaction/initialize", {
      method: "POST",
      headers: {
        authorization: `Bearer ${secret}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        email,
        amount: amountNgn * 100,
        currency: "NGN",
        metadata: { product: "CaveBettor", plan: planName, seats: 1, interval },
        callback_url: `${new URL(request.url).origin}/settings?billing=success`,
      }),
      signal: AbortSignal.timeout(12_000),
    });
    const data = await res.json();
    if (!res.ok)
      return json(
        {
          ok: false,
          message: data?.message ?? "Paystack rejected the request.",
        },
        { status: 502 },
      );
    return json({
      ok: true,
      mode: "live",
      plan: planName,
      amountNgn,
      interval,
      authorizationUrl: data?.data?.authorization_url,
      reference: data?.data?.reference,
    });
  } catch (error) {
    return json(
      {
        ok: false,
        message: error instanceof Error ? error.message : "Checkout failed.",
      },
      { status: 502 },
    );
  }
};
