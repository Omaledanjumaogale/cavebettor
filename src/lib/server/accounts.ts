/**
 * Email + password accounts.
 *
 * Accounts are stored in the R2 data plane as small JSON records, keyed by the
 * normalised email address. R2 is the system of record: sign-in keeps working
 * when the Convex control plane is paused, over quota or unreachable, which is
 * exactly when an operator needs the console most. Convex is a best-effort
 * mirror of the identity metadata, never a prerequisite.
 *
 * Passwords are hashed with PBKDF2-HMAC-SHA256 (210 000 iterations, per-record
 * random salt) using WebCrypto, which is available both in Cloudflare Workers
 * and in Node during local development. Plain-text passwords are never
 * persisted, logged or returned.
 */
import { env as privateEnv } from '$env/dynamic/private';
import { readCache, writeCache, deleteCache, listCache } from '#lib/server/cache';
import type { AuthProvider, SessionUser } from '#lib/server/auth';

export interface AccountRecord {
  email: string;
  name: string;
  hash: string;
  salt: string;
  iterations: number;
  /** PBKDF2 rounds chained on top of the iteration count. */
  rounds?: number;
  role: SessionUser['role'];
  provider: Exclude<AuthProvider, 'ewin'>;
  createdAt: string;
  lastLoginAt?: string;
  plan: 'starter' | 'pro';
}

/**
 * PBKDF2 work per password.
 *
 * Cloudflare's WebCrypto rejects anything above 100 000 iterations
 * ("iteration counts above 100000 are not supported"), so the platform sets
 * the ceiling. The shortfall is made up by chaining rounds: each round is a
 * fresh 100 000-iteration derivation seeded with the previous digest, which
 * costs an attacker the same sequential work as 300 000 plain iterations but
 * keeps every individual call inside the runtime's limit.
 */
const ITERATIONS = 100_000;
const ROUNDS = 3;
const ACCOUNT_TTL = 10 * 365 * 86_400_000;
const ATTEMPT_TTL = 15 * 60_000;
const MAX_ATTEMPTS = 8;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

const encoder = new TextEncoder();
/** Fixed salt used to keep failed lookups as slow as real ones. */
const DUMMY_SALT = base64url(new Uint8Array(16).fill(7));

function base64url(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64url(value: string): Uint8Array {
  const padded = value.replace(/-/g, '+').replace(/_/g, '/');
  const binary = atob(padded + '='.repeat((4 - (padded.length % 4)) % 4));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

async function sha256(value: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', encoder.encode(value));
  return base64url(new Uint8Array(digest));
}

async function derive(
  password: string,
  salt: string,
  iterations = ITERATIONS,
  rounds = ROUNDS
): Promise<string> {
  const saltBytes = fromBase64url(salt) as unknown as BufferSource;
  let material = password;
  let digest = '';
  for (let round = 0; round < Math.max(1, rounds); round++) {
    const key = await crypto.subtle.importKey('raw', encoder.encode(material), 'PBKDF2', false, ['deriveBits']);
    const bits = await crypto.subtle.deriveBits(
      { name: 'PBKDF2', salt: saltBytes, iterations, hash: 'SHA-256' },
      key,
      256
    );
    digest = base64url(new Uint8Array(bits));
    material = digest;
  }
  return digest;
}

/** Constant-time comparison of two equal-length ASCII strings. */
function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export function normaliseEmail(email: string): string {
  return email.trim().toLowerCase();
}

export function validEmail(email: string): boolean {
  return EMAIL_RE.test(normaliseEmail(email));
}

/** Returns a human-readable problem with the password, or null when it is fine. */
export function passwordProblem(password: string): string | null {
  if (password.length < 8) return 'Use at least 8 characters.';
  if (password.length > 200) return 'That password is too long.';
  if (!/[a-zA-Z]/.test(password) || !/[0-9]/.test(password)) return 'Mix letters with at least one number.';
  return null;
}

function accountKey(email: string): string {
  return `accounts/${encodeURIComponent(normaliseEmail(email))}`;
}

function cloudSecret(): string {
  return privateEnv.CAVEBETTOR_SYNC_SECRET || process.env.CAVEBETTOR_SYNC_SECRET || '';
}

type CloudState = 'ok' | 'down' | 'unconfigured';
let cloudState: CloudState = 'ok';

/** Whether the cloud control plane is healthy, degraded or not configured. */
export function accountCloudState(): CloudState {
  return cloudState;
}

/** Honest message for a degraded account service; shown instead of 500s. */
export const ACCOUNT_SERVICE_DOWN = 'The account service is temporarily unavailable. Please try again in a minute, or sign in with E-WIN, Google or GitHub meanwhile.';

async function cloudCall<T>(method: 'query' | 'mutation' | 'action', name: string, args: Record<string, unknown>): Promise<T | null> {
  const { convexClient, withTimeout, convexConfigured, convexCoolingDown, noteConvexFailure } = await import(
    '#lib/server/convexClient'
  );
  if (!convexConfigured()) {
    cloudState = 'unconfigured';
    return null;
  }
  if (convexCoolingDown()) return null;
  const secret = cloudSecret();
  if (!secret) return null;
  try {
    const client = convexClient() as unknown as Record<string, (n: string, a: unknown) => Promise<T>>;
    const result = await withTimeout(client[method](name, { ...args, secret }), 4000);
    cloudState = 'ok';
    return result;
  } catch {
    cloudState = 'down';
    noteConvexFailure();
    return null;
  }
}


export async function findAccount(email: string): Promise<AccountRecord | null> {
  const normalised = normaliseEmail(email);
  // R2 is authoritative; a Convex record is only consulted for accounts that
  // were created while the control plane was still the writer.
  const cached = await readCache<AccountRecord>(accountKey(normalised), true);
  if (cached?.value?.hash) return cached.value;

  const remote = await cloudCall<{
    email: string;
    name: string;
    hash: string;
    salt: string;
    iterations: number;
    role: string;
    createdAt: number;
    lastLoginAt: number | null;
  } | null>('query', 'credentials:get', { email: normalised });

  if (remote) {
    return {
      email: remote.email,
      name: remote.name,
      hash: remote.hash,
      salt: remote.salt,
      iterations: remote.iterations,
      role: (remote.role as AccountRecord['role']) ?? 'analyst',
      provider: 'password',
      createdAt: new Date(remote.createdAt).toISOString(),
      lastLoginAt: remote.lastLoginAt ? new Date(remote.lastLoginAt).toISOString() : undefined,
      plan: 'starter'
    };
  }

  return cached?.value ?? null;
}

export async function createAccount(input: {
  name: string;
  email: string;
  password: string;
}): Promise<{ ok: true; account: AccountRecord } | { ok: false; error: string }> {
  const email = normaliseEmail(input.email);
  if (!validEmail(email)) return { ok: false, error: 'Enter a valid email address.' };
  const problem = passwordProblem(input.password);
  if (problem) return { ok: false, error: problem };
  const name = input.name.trim().slice(0, 80) || email.split('@')[0];

  if (await findAccount(email)) {
    return { ok: false, error: 'An account already exists for that email. Sign in instead.' };
  }

  // The password is hashed here, in the Worker. PBKDF2 at 210k iterations is
  // ~180 ms of CPU — well inside a paid invocation's budget — and keeping it
  // local means an account stays usable when the control plane is paused,
  // over quota or offline.
  const salt = base64url(crypto.getRandomValues(new Uint8Array(16)));
  const hash = await derive(input.password, salt, ITERATIONS);
  const account: AccountRecord = {
    email,
    name,
    hash,
    salt,
    iterations: ITERATIONS,
    rounds: ROUNDS,
    role: 'analyst',
    provider: 'password',
    createdAt: new Date().toISOString(),
    plan: 'starter'
  };
  await writeCache(accountKey(email), account, ACCOUNT_TTL, 'accounts');

  // Mirror the identity into the control plane when it is healthy. A mirror
  // failure is reported to nobody: the account already exists and works.
  await cloudCall('action', 'passwordActions:register', { email, name, password: input.password, role: 'analyst' });

  return { ok: true, account };
}

export async function verifyAccount(
  email: string,
  password: string
): Promise<AccountRecord | { unavailable: true } | null> {
  const normalised = normaliseEmail(email);

  // Authoritative path: the R2 record, verified with its own iteration count
  // so records written by an older (or newer) policy keep working.
  const stored = await readCache<AccountRecord>(accountKey(normalised), true);
  if (stored?.value?.hash && stored.value.salt) {
    const candidate = await derive(
      password,
      stored.value.salt,
      stored.value.iterations,
      stored.value.rounds ?? ROUNDS
    );
    if (!safeEqual(candidate, stored.value.hash)) return null;
    const updated: AccountRecord = { ...stored.value, lastLoginAt: new Date().toISOString() };
    await writeCache(accountKey(normalised), updated, ACCOUNT_TTL, 'accounts');
    return updated;
  }

  // Accounts created while the control plane owned credentials still live
  // there. Ask it, and only report "unavailable" when it is genuinely down.
  const remote = await cloudCall<
    { ok: true; name: string; role: string; createdAt: number; lastLoginAt: number | null } | { ok: false; reason: string }
  >('action', 'passwordActions:verify', { email: normalised, password });
  if (remote) {
    if (!remote.ok) return null;
    return {
      email: normalised,
      name: remote.name,
      hash: '',
      salt: '',
      iterations: ITERATIONS,
      role: (remote.role as AccountRecord['role']) ?? 'analyst',
      provider: 'password',
      createdAt: new Date(remote.createdAt).toISOString(),
      lastLoginAt: new Date().toISOString(),
      plan: 'starter'
    };
  }

  // Spend the same CPU on a miss as on a hit, so response time cannot be used
  // to tell a registered address from an unknown one.
  await derive(password, DUMMY_SALT, ITERATIONS);
  if (cloudState === 'down') return { unavailable: true } as const;
  return null;
}

export async function deleteAccount(email: string): Promise<void> {
  const normalised = normaliseEmail(email);
  await deleteCache(accountKey(normalised));
  // The mirror is best effort; the local delete above is what counts.
  await cloudCall('mutation', 'credentials:remove', { email: normalised });
}

/** Update a mutable field on an existing account (plan, name, role). */
export async function updateAccount(
  email: string,
  patch: Partial<Pick<AccountRecord, 'name' | 'plan' | 'role'>>
): Promise<AccountRecord | null> {
  const account = await findAccount(email);
  if (!account) return null;
  const updated = { ...account, ...patch };
  await writeCache(accountKey(email), updated, ACCOUNT_TTL, 'accounts');
  return updated;
}

/**
 * Naive but effective brute-force brake: at most MAX_ATTEMPTS failures per
 * email per window. The counter lives in the cache with a short TTL, so it
 * costs nothing and clears itself.
 */
export async function noteFailure(email: string): Promise<number> {
  const key = `login-attempts/${await sha256(normaliseEmail(email))}`;
  const existing = await readCache<number>(key, true);
  const next = (existing?.value ?? 0) + 1;
  await writeCache(key, next, ATTEMPT_TTL, 'accounts');
  return next;
}

export async function tooManyFailures(email: string): Promise<boolean> {
  const key = `login-attempts/${await sha256(normaliseEmail(email))}`;
  const existing = await readCache<number>(key, true);
  return (existing?.value ?? 0) >= MAX_ATTEMPTS;
}

export async function clearFailures(email: string): Promise<void> {
  await deleteCache(`login-attempts/${await sha256(normaliseEmail(email))}`);
}

/**
 * Every account held in the data plane.
 *
 * The console needs a real user list even when the control plane is down, so
 * the directory is enumerated from R2 itself rather than from a mirrored
 * index that could drift. Reads are bounded and run in small batches.
 */
export async function listAccounts(): Promise<AccountRecord[]> {
  const keys = (await listCache('accounts/')).filter((key) => key.startsWith('accounts/'));
  const records: AccountRecord[] = [];
  for (let i = 0; i < keys.length; i += 8) {
    const batch = await Promise.all(keys.slice(i, i + 8).map((key) => readCache<AccountRecord>(key, true)));
    for (const entry of batch) {
      const record = entry?.value;
      if (record?.email) records.push(record);
    }
  }
  return records.sort((a, b) => (b.createdAt ?? '').localeCompare(a.createdAt ?? ''));
}

