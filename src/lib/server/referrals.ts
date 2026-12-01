/**
 * Referral (downline) engine.
 *
 * Every CaveBettor account carries a unique referral code that is linked to
 * the central E-WIN Project platform identity. When a user's downline signs
 * up through that code and pays on this platform (e-book / subscription
 * checkout), 25% of every naira paid is credited — continuously, on every
 * payment — into the referrer's earnings wallet.
 *
 * Storage is R2 (via the cache envelope), one document per concern, so the
 * credit path costs a handful of small reads/writes and never depends on the
 * Convex control plane (which can be disabled on the free plan):
 *
 *   referrals/by-code/<code>.json     { code, owner, downline: [{email, joinedAt}] }
 *   referrals/by-email/<email>.json   { referredBy, joinedAt }
 *   referrals/wallet/<email>.json     { balanceKobo, lifetimeKobo }
 *   referrals/ledger/<owner>.json     { entries: [{at, from, amountKobo, receipt}] }
 *   referrals/payouts/<owner>.json    { requests: [{at, amountKobo, status}] }
 */
import { readCache, writeCache } from '#lib/server/cache';

export const REFERRAL_RATE = 0.25;
/** Referral earnings ledger TTL — ten years, matching account retention. */
const REFERRAL_TTL = 10 * 365 * 86_400_000;

export interface DownlineEntry {
  email: string;
  joinedAt: string;
}

export interface ReferralCodeDoc {
  code: string;
  owner: string;
  createdAt: string;
  downline: DownlineEntry[];
}

export interface ReferralLedgerEntry {
  at: string;
  from: string;
  amountKobo: number;
  receipt: string;
  planId?: string;
}

export interface ReferralWallet {
  balanceKobo: number;
  lifetimeKobo: number;
  updatedAt: string;
}

export interface ReferralLedgerDoc {
  entries: ReferralLedgerEntry[];
  lifetimeKobo: number;
}

export interface PayoutRequest {
  at: string;
  amountKobo: number;
  status: 'requested' | 'paid';
}

const encoder = new TextEncoder();

async function sha256(value: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', encoder.encode(value));
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

/**
 * Unique, stable, non-PII referral code for an account. Derived from the
 * account's email (the account identity key) so it survives sessions and
 * device changes and matches the user's ID on the E-WIN platform.
 */
export async function referralCode(email: string): Promise<string> {
  const digest = await sha256(email.toLowerCase());
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no I/O/0/1 confusables
  let code = 'CB-';
  for (let i = 0; i < 8; i += 1) {
    code += alphabet[parseInt(digest[i] + digest[i + 8], 16) % alphabet.length];
  }
  return code;
}

const emailKey = (email: string) => email.toLowerCase();

async function readJson<T>(key: string): Promise<T | null> {
  try {
    const hit = await readCache<T>(key, true);
    return hit?.value ?? null;
  } catch {
    return null;
  }
}

async function writeJson(key: string, value: unknown): Promise<void> {
  await writeCache(key, value, REFERRAL_TTL, 'referrals');
}

/** Register a downline member under a referral code. Idempotent. */
export async function captureReferral(codeRaw: string, newEmail: string): Promise<boolean> {
  const code = (codeRaw || '').trim().toUpperCase();
  const email = emailKey(newEmail);
  if (!/^CB-[A-Z2-9]{8}$/.test(code) || !email) return false;

  const ownerDoc = await readJson<ReferralCodeDoc>(`referrals/by-code/${code}`);
  if (!ownerDoc) return false;
  // Self-referral is not a thing.
  if (ownerDoc.owner === email) return false;

  if (!ownerDoc.downline.some((entry) => entry.email === email)) {
    ownerDoc.downline.push({ email, joinedAt: new Date().toISOString() });
    await writeJson(`referrals/by-code/${code}`, ownerDoc);
  }
  const existing = await readJson<{ referredBy: string; joinedAt: string }>(`referrals/by-email/${email}`);
  if (!existing) {
    await writeJson(`referrals/by-email/${email}`, { referredBy: code, joinedAt: new Date().toISOString() });
  }
  return true;
}

/** The code (and owner linkage) for a downline member, if any. */
export async function referrerOf(email: string): Promise<string | null> {
  const doc = await readJson<{ referredBy: string }>(`referrals/by-email/${emailKey(email)}`);
  return doc?.referredBy ?? null;
}

/**
 * Credit 25% of a successful payment to the payer's referrer, automatically,
 * on every payment ("continuously"). Idempotent per receipt, so retries and
 * double-invocations never double-pay.
 */
export async function creditReferralCommission(
  payerEmail: string,
  amountKoboPaid: number,
  receipt: string,
  planId?: string,
): Promise<{ credited: boolean; referrer?: string; amountKobo?: number }> {
  if (!Number.isFinite(amountKoboPaid) || amountKoboPaid <= 0) return { credited: false };
  const payer = emailKey(payerEmail);
  const code = await referrerOf(payer);
  if (!code) return { credited: false };

  const ownerDoc = await readJson<ReferralCodeDoc>(`referrals/by-code/${code}`);
  if (!ownerDoc) return { credited: false };
  const owner = emailKey(ownerDoc.owner);

  const commissionKobo = Math.round(amountKoboPaid * REFERRAL_RATE);
  if (commissionKobo <= 0) return { credited: false, referrer: owner };

  const ledgerKey = `referrals/ledger/${owner}`;
  const ledger = (await readJson<ReferralLedgerDoc>(ledgerKey)) ?? { entries: [], lifetimeKobo: 0 };
  if (ledger.entries.some((entry) => entry.receipt === receipt && entry.from === payer)) {
    return { credited: false, referrer: owner };
  }

  const at = new Date().toISOString();
  ledger.entries.push({ at, from: payer, amountKobo: commissionKobo, receipt, planId });
  if (ledger.entries.length > 500) ledger.entries = ledger.entries.slice(-500);
  ledger.lifetimeKobo += commissionKobo;
  await writeJson(ledgerKey, ledger);

  const walletKey = `referrals/wallet/${owner}`;
  const wallet = (await readJson<ReferralWallet>(walletKey)) ?? {
    balanceKobo: 0,
    lifetimeKobo: 0,
    updatedAt: at
  };
  wallet.balanceKobo += commissionKobo;
  wallet.lifetimeKobo += commissionKobo;
  wallet.updatedAt = at;
  await writeJson(walletKey, wallet);

  return { credited: true, referrer: owner, amountKobo: commissionKobo };
}

export interface ReferralSummary {
  code: string;
  link: string;
  ratePct: number;
  balanceKobo: number;
  lifetimeKobo: number;
  downlineCount: number;
  downline: DownlineEntry[];
  entries: ReferralLedgerEntry[];
}

/** The earnings card a signed-in user sees on settings. */
export async function referralSummary(email: string, origin: string): Promise<ReferralSummary> {
  const owner = emailKey(email);
  const code = await referralCode(owner);

  // Seed the code doc on first view so the code is always shareable.
  let ownerDoc = await readJson<ReferralCodeDoc>(`referrals/by-code/${code}`);
  if (!ownerDoc) {
    ownerDoc = { code, owner, createdAt: new Date().toISOString(), downline: [] };
    await writeJson(`referrals/by-code/${code}`, ownerDoc);
  }

  const [wallet, ledger] = await Promise.all([
    readJson<ReferralWallet>(`referrals/wallet/${owner}`),
    readJson<ReferralLedgerDoc>(`referrals/ledger/${owner}`)
  ]);

  return {
    code,
    link: `${origin}/auth/register?ref=${code}`,
    ratePct: REFERRAL_RATE * 100,
    balanceKobo: wallet?.balanceKobo ?? 0,
    lifetimeKobo: Math.max(ledger?.lifetimeKobo ?? 0, wallet?.lifetimeKobo ?? 0),
    downlineCount: ownerDoc.downline.length,
    downline: [...ownerDoc.downline].sort((a, b) => b.joinedAt.localeCompare(a.joinedAt)),
    entries: (ledger?.entries ?? []).slice(-20).reverse()
  };
}

/** Request a payout of the current balance to the E-WIN central wallet. */
export async function requestPayout(
  email: string,
): Promise<{ ok: boolean; amountKobo?: number; error?: string }> {
  const owner = emailKey(email);
  const wallet = await readJson<ReferralWallet>(`referrals/wallet/${owner}`);
  if (!wallet || wallet.balanceKobo <= 0) {
    return { ok: false, error: 'No referral balance to pay out yet.' };
  }
  const minimumKobo = 100_000; // ₦1,000 minimum payout
  if (wallet.balanceKobo < minimumKobo) {
    return {
      ok: false,
      error: `Payouts start at ₦${(minimumKobo / 100).toLocaleString()} — keep earning.`,
    };
  }
  const amountKobo = wallet.balanceKobo;
  const at = new Date().toISOString();
  const doc = (await readJson<{ requests: PayoutRequest[] }>(`referrals/payouts/${owner}`)) ?? { requests: [] };
  doc.requests.push({ at, amountKobo, status: 'requested' });
  if (doc.requests.length > 100) doc.requests = doc.requests.slice(-100);
  await writeJson(`referrals/payouts/${owner}`, doc);

  // Balance moves to pending the moment the request is accepted.
  wallet.balanceKobo = 0;
  wallet.updatedAt = at;
  await writeJson(`referrals/wallet/${owner}`, wallet);
  return { ok: true, amountKobo };
}
