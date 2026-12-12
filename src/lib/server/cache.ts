/**
 * Bulk-data cache (data plane).
 *
 * Convex is deliberately NOT used for provider payloads: fixtures, odds,
 * training archives and provider responses are large, rewritten often and
 * would burn the free-tier database and egress allowances. They live in
 * Cloudflare R2 instead, and Convex only keeps tiny pointers/metadata.
 *
 * Outside Cloudflare (local dev, vitest) the same interface is served from an
 * in-process map with the same TTL semantics, so behaviour is identical.
 */

export interface CacheMeta {
  key: string;
  body: string;
  contentType: string;
  storedAt: number;
  expiresAt: number;
  bytes: number;
  provider?: string;
  etag?: string;
}

interface R2BucketLike {
  get(key: string): Promise<{ text(): Promise<string>; httpEtag?: string } | null>;
  put(key: string, value: string | ArrayBuffer | ReadableStream, options?: unknown): Promise<{ etag?: string } | void>;
  delete(key: string): Promise<void>;
  head(key: string): Promise<{ size?: number; etag?: string } | null>;
}

export interface CacheEnv {
  R2?: R2BucketLike;
}

const memory = new Map<string, CacheMeta>();
const MAX_MEMORY_ENTRIES = 240;

export function cacheEnv(): CacheEnv | undefined {
  const holder = globalThis as unknown as { __cavebettorEnv?: CacheEnv };
  return holder.__cavebettorEnv;
}

export function registerCacheEnv(env: CacheEnv | undefined) {
  if (!env) return;
  const holder = globalThis as unknown as { __cavebettorEnv?: CacheEnv };
  holder.__cavebettorEnv = { ...(holder.__cavebettorEnv ?? {}), ...env };
}

function bucket(): R2BucketLike | undefined {
  return cacheEnv()?.R2;
}

// `cloudflare:workers` env fallback. The request hook registers the bucket
// from `event.platform.env`, but that plumbing is adapter-version dependent;
// resolving the binding directly from the Workers runtime env makes the data
// plane work regardless. Resolution is memoised per isolate and only ever
// attempted when no bucket was registered (local dev keeps the fs path).
// (Module typing lives in src/cloudflare-workers.d.ts — an augmentation
// inside a module file is not a valid ambient declaration.)
let cfBucketPromise: Promise<R2BucketLike | undefined> | null = null;
const warnedFeedMisses = new Set<string>();
async function resolveBucket(): Promise<R2BucketLike | undefined> {
  const direct = bucket();
  if (direct) return direct;
  cfBucketPromise ??= (async () => {
    try {
      const mod = await import('cloudflare:workers');
      const env = (mod as { env?: Record<string, unknown> }).env;
      return (env?.CAVEBETTOR_DATA ?? env?.DATA ?? env?.R2_BUCKET) as R2BucketLike | undefined;
    } catch {
      return undefined;
    }
  })();
  return cfBucketPromise;
}

/**
 * Filesystem mirror of the data plane.
 *
 * Pre-rendered pages are built on a machine with no R2 binding, so without a
 * filesystem fallback every static page froze on the engine fallback universe
 * even though the collector had filled R2 with real fixtures. The build seeds
 * `.build-cache/` from R2 (`scripts/fetch-r2-snapshot.mjs`) and the same
 * read/write path then serves the real provider feed at prerender time.
 */
const FS_DIR = process.env.CAVEBETTOR_CACHE_DIR || '.build-cache';

interface FsLike {
  readFile(path: string, enc: string): Promise<string>;
  writeFile(path: string, body: string, enc: string): Promise<void>;
  mkdir(path: string, opts: { recursive: boolean }): Promise<string | undefined>;
  unlink(path: string): Promise<void>;
}

let fsMod: FsLike | null | undefined;

async function fs(): Promise<FsLike | null> {
  if (fsMod !== undefined) return fsMod;
  try {
    fsMod = (await import('node:fs/promises')) as unknown as FsLike;
  } catch {
    fsMod = null;
  }
  return fsMod;
}

async function fsReadMeta(key: string): Promise<CacheMeta | null> {
  const mod = await fs();
  if (!mod) return null;
  try {
    const body = await mod.readFile(`${FS_DIR}/${keyPath(key)}`, 'utf8');
    const parsed = JSON.parse(body) as { value: unknown; storedAt: number; expiresAt: number };
    if (!parsed || typeof parsed !== 'object' || !('value' in parsed)) return null;
    return { key, body, contentType: 'application/json', storedAt: parsed.storedAt ?? 0, expiresAt: parsed.expiresAt ?? 0, bytes: body.length };
  } catch {
    return null;
  }
}

async function fsWriteMeta(key: string, body: string): Promise<void> {
  const mod = await fs();
  if (!mod) return;
  try {
    const path = `${FS_DIR}/${keyPath(key)}`;
    await mod.mkdir(path.slice(0, path.lastIndexOf('/')), { recursive: true });
    await mod.writeFile(path, body, 'utf8');
  } catch {
    /* read-only filesystem or no fs — the in-memory copy still works */
  }
}

async function fsDelete(key: string): Promise<void> {
  const mod = await fs();
  if (!mod) return;
  try {
    await mod.unlink(`${FS_DIR}/${keyPath(key)}`);
  } catch {
    /* already gone */
  }
}

function keyPath(key: string): string {
  return `cavebettor/${key}.json`;
}

export interface CacheReadResult<T = unknown> {
  value: T;
  storedAt: number;
  expiresAt: number;
  bytes: number;
  stale: boolean;
  source: 'r2' | 'memory';
}

/** Read a cached payload. Stale entries are returned but flagged. */
export async function readCache<T = unknown>(key: string, allowStale = true): Promise<CacheReadResult<T> | null> {
  const r2 = await resolveBucket();
  if (r2) {
    try {
      const object = await r2.get(keyPath(key));
      if (!object && key.startsWith('feed/') && !warnedFeedMisses.has(key)) {
        warnedFeedMisses.add(key);
        console.warn(`[cache] R2 miss for ${keyPath(key)} — provider feed unreadable in this isolate`);
      }
      if (object) {
        const body = await object.text();
        const parsed = JSON.parse(body) as { value: T; storedAt: number; expiresAt: number };
        if (!parsed || typeof parsed !== 'object' || !('value' in parsed)) return null;
        const stale = parsed.expiresAt <= Date.now();
        if (!stale || allowStale) {
          return {
            value: parsed.value,
            storedAt: parsed.storedAt,
            expiresAt: parsed.expiresAt,
            bytes: body.length,
            stale,
            source: 'r2'
          };
        }
        return null;
      }
    } catch {
      /* fall through to memory */
    }
  }

  // No R2 binding (build time, local dev): read the filesystem mirror, then
  // the in-process map.
  const file = await fsReadMeta(key);
  const hit = memory.get(key) ?? (file ? { body: file.body, storedAt: file.storedAt, expiresAt: file.expiresAt, bytes: file.bytes } : null);
  if (!hit) return null;
  const stale = hit.expiresAt <= Date.now();
  if (stale && !allowStale) return null;
  let value: T;
  try {
    value = (JSON.parse(hit.body) as { value: T }).value;
  } catch {
    return null;
  }
  return {
    value,
    storedAt: hit.storedAt,
    expiresAt: hit.expiresAt,
    bytes: hit.bytes,
    stale,
    source: file && !memory.has(key) ? 'r2' : 'memory'
  };
}

/** Write a payload to the data plane. */
export async function writeCache(key: string, value: unknown, ttlMs: number, provider?: string): Promise<CacheMeta> {
  const now = Date.now();
  const expiresAt = now + ttlMs;
  const body = JSON.stringify({ value, storedAt: now, expiresAt });
  const meta: CacheMeta = {
    key,
    body,
    contentType: 'application/json',
    storedAt: now,
    expiresAt,
    bytes: body.length,
    provider
  };

  const r2 = await resolveBucket();
  if (r2) {
    try {
      await r2.put(keyPath(key), body, { httpMetadata: { contentType: 'application/json' } });
    } catch {
      /* keep the in-memory copy so the request still succeeds */
    }
  } else {
    // Build time / local dev: mirror the write so the next prerender (and the
    // same build's later pages) see it.
    await fsWriteMeta(key, body);
  }

  if (memory.size >= MAX_MEMORY_ENTRIES) {
    const oldest = memory.keys().next().value;
    if (oldest) memory.delete(oldest);
  }
  memory.set(key, meta);
  return meta;
}

/**
 * Enumerate the keys held under a prefix.
 *
 * R2 lists natively and paginates; the in-process map answers for local dev.
 * This is for small, bounded namespaces (the account directory) — never for
 * the bulk fixture feed, where a listing would cost more than a direct read.
 */
export async function listCache(prefix: string): Promise<string[]> {
  const r2 = (await resolveBucket()) as
    | (R2BucketLike & {
        list?: (options: { prefix: string; limit?: number; cursor?: string }) => Promise<{
          objects: { key: string }[];
          truncated?: boolean;
          cursor?: string;
        }>;
      })
    | undefined;
  if (r2?.list) {
    const keys: string[] = [];
    let cursor: string | undefined;
    for (let page = 0; page < 20; page++) {
      const result = await r2.list({ prefix: `cavebettor/${prefix}`, limit: 500, ...(cursor ? { cursor } : {}) });
      for (const object of result.objects ?? []) {
        keys.push(object.key.replace(/^cavebettor\//, '').replace(/\.json$/, ''));
      }
      cursor = result.truncated ? result.cursor : undefined;
      if (!cursor) break;
    }
    return keys;
  }
  return [...memory.keys()].filter((key) => key.startsWith(prefix));
}

/** Remove a cached payload. */
export async function deleteCache(key: string): Promise<void> {
  memory.delete(key);
  const r2 = bucket();
  if (r2) {
    try {
      await r2.delete(keyPath(key));
    } catch {
      /* already gone or permission issue — nothing else to do */
    }
  } else {
    await fsDelete(key);
  }
}

/** Drop a payload only when it actually changed, so R2 writes stay rare. */
export async function writeCacheIfChanged(key: string, value: unknown, ttlMs: number, provider?: string): Promise<{ changed: boolean; meta: CacheMeta }> {
  const existing = await readCache<unknown>(key, true);
  const next = JSON.stringify(value);
  if (existing) {
    const previous = JSON.stringify(existing.value);
    if (previous === next) {
      return { changed: false, meta: { key, body: previous, contentType: 'application/json', storedAt: existing.storedAt, expiresAt: existing.expiresAt, bytes: existing.bytes, provider } };
    }
  }
  const meta = await writeCache(key, value, ttlMs, provider);
  return { changed: true, meta };
}
