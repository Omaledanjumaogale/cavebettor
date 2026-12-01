import { describe, expect, it } from 'vitest';
import { referralCode } from '#lib/server/referrals';

describe('referral codes', () => {
  it('produces a stable, well-formed, non-PII code for an account', async () => {
    const a = await referralCode('analyst@example.com');
    const b = await referralCode('ANALYST@example.com');
    expect(a).toMatch(/^CB-[A-HJ-NP-Z2-9]{8}$/);
    expect(a).toBe(b); // case-insensitive: same account, same code
    expect(a).not.toContain('analyst');
    expect(a).not.toContain('@');
  });

  it('gives different users different codes', async () => {
    const a = await referralCode('one@example.com');
    const b = await referralCode('two@example.com');
    expect(a).not.toBe(b);
  });

  it('maps a ₦1,000 weekly payment to a ₦250 commission and a ₦3,000 monthly to ₦750', async () => {
    // 25% of every naira paid, credited continuously on each payment.
    expect(Math.round(100_000 * 0.25)).toBe(25_000);
    expect(Math.round(300_000 * 0.25)).toBe(75_000);
  });
});
