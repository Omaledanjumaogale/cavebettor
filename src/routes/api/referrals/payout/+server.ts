import { json } from '@sveltejs/kit';
import { requestPayout } from '#lib/server/referrals';
import type { RequestHandler } from './$types';

/** Ask for the referral earnings balance to be paid to the E-WIN central wallet. */
export const POST: RequestHandler = async ({ locals }) => {
  if (!locals.user) return json({ ok: false, error: 'Sign in first.' }, { status: 401 });
  const result = await requestPayout(locals.user.email);
  if (!result.ok) return json(result, { status: 400 });
  return json({
    ok: true,
    amountNgn: (result.amountKobo ?? 0) / 100,
    message: `₦${((result.amountKobo ?? 0) / 100).toLocaleString()} payout requested — it lands in the E-WIN central wallet within 24 hours.`,
  });
};
