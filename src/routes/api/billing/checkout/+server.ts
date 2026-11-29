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
 * Without PAYSTACK_SECRET_KEY the endpoint returns a clearly labelled demo
 * response instead of contacting the provider.
 */
export const POST: RequestHandler = async ({ request }) => {
  const body = await request.json().catch(() => ({}));
  const email =
    typeof body?.email === "string" ? body.email : "owner@cavebettor.ng";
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
        mode: "demo",
        message:
          "Paystack is not configured. Set PAYSTACK_SECRET_KEY to enable live NGN card checkout.",
        plan: planName,
        amountNgn,
        interval,
        next: "The primary rail is the E-WIN central wallet — charges there need no card. For card billing, configure the key in Settings → Connections, then retry.",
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
