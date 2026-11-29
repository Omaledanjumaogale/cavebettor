/**
 * Seed the build-time cache mirror from production R2.
 *
 * Pre-rendered pages have no Cloudflare bindings, so without a local copy of
 * the collected provider feed every static page rendered the engine fallback
 * universe (simulated fixtures) even when production held thousands of real
 * ones. This script pulls the cached feed objects the prerendered pages read
 * (`cavebettor/feed/*`, `cavebettor/engine/*`) from R2 via the Cloudflare REST
 * API into `.build-cache/`, where `src/lib/server/cache.ts` reads them at
 * prerender time.
 *
 * Credentials (all optional — the script no-ops with a warning so a build
 * without credentials still succeeds, just on engine data):
 *   CLOUDFLARE_API_TOKEN   token with R2 Object Read on the bucket
 *   CLOUDFLARE_ACCOUNT_ID
 *   CAVEBETTOR_R2_BUCKET   default cavebettor-data
 *   CAVEBETTOR_CACHE_DIR   default .build-cache
 */
import { mkdirSync, writeFileSync, rmSync, existsSync, statSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

// This script runs before Vite, so it does not see .env.local automatically.
// Load it (without overriding real environment variables) for local builds.
try {
  if (existsSync('.env.local')) {
    for (const line of readFileSync('.env.local', 'utf8').split(/\r?\n/)) {
      const match = line.match(/^([A-Z0-9_]+)=(.*)$/);
      if (match && !process.env[match[1]]) process.env[match[1]] = match[2].replace(/^['"]|['"]$/g, '');
    }
  }
} catch {
  /* env file unreadable — real env vars or CI secrets still apply */
}

const ACCOUNT = process.env.CLOUDFLARE_ACCOUNT_ID || '';
const TOKEN = process.env.CLOUDFLARE_API_TOKEN || process.env.CF_TOKEN || '';
const BUCKET = process.env.CAVEBETTOR_R2_BUCKET || 'cavebettor-data';
const DIR = process.env.CAVEBETTOR_CACHE_DIR || '.build-cache';
const PREFIXES = ['cavebettor/feed/', 'cavebettor/engine/'];
const API = `https://api.cloudflare.com/client/v4/accounts/${ACCOUNT}/r2/buckets/${BUCKET}/objects`;

function log(message) {
  console.log(`[r2-snapshot] ${message}`);
}

if (!TOKEN || !ACCOUNT) {
  log('no credentials (CLOUDFLARE_API_TOKEN / CLOUDFLARE_ACCOUNT_ID) — build continues on engine data');
  process.exit(0);
}

const headers = { Authorization: `Bearer ${TOKEN}` };

async function listObjects(prefix) {
  const out = [];
  let cursor = '';
  for (let page = 0; page < 100; page++) {
    const url = `${API}?prefix=${encodeURIComponent(prefix)}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`;
    const res = await fetch(url, { headers });
    const json = await res.json();
    if (!json.success) throw new Error(`R2 list failed: ${JSON.stringify(json.errors).slice(0, 300)}`);
    out.push(...(json.result || []));
    const info = json.result_info || {};
    if (info.truncated && info.cursor) cursor = info.cursor;
    else break;
  }
  return out;
}

async function download(key) {
  const res = await fetch(`${API}/${encodeURIComponent(key)}`, { headers });
  if (!res.ok) throw new Error(`R2 get ${key} -> ${res.status}`);
  return Buffer.from(await res.arrayBuffer());
}

try {
  // Refresh the mirror in one pass so a failed download cannot leave a
  // half-stale mix with the previous snapshot.
  const staging = `${DIR}.staging`;
  rmSync(staging, { recursive: true, force: true });

  const objects = [];
  for (const prefix of PREFIXES) objects.push(...(await listObjects(prefix)));
  if (!objects.length) {
    log('no cached feed objects found in R2 — build continues on engine data');
    rmSync(staging, { recursive: true, force: true });
    process.exit(0);
  }

  mkdirSync(staging, { recursive: true });
  let bytes = 0;
  let newest = 0;
  for (const object of objects) {
    const body = await download(object.key);
    const path = join(staging, object.key);
    mkdirSync(path.slice(0, path.lastIndexOf('/')), { recursive: true });
    writeFileSync(path, body);
    bytes += body.length;
    newest = Math.max(newest, Date.parse(object.last_modified || '') || 0);
  }

  // Atomic swap: mirror now reflects exactly what was downloaded.
  if (existsSync(DIR)) rmSync(DIR, { recursive: true, force: true });
  if (existsSync(staging)) {
    const fsMod = await import('node:fs');
    fsMod.renameSync(staging, DIR);
  }

  const fixtures = objects.find((o) => o.key.endsWith('feed/fixtures.json'));
  log(`seeded ${objects.length} object(s), ${(bytes / 1_048_576).toFixed(1)} MiB, newest ${newest ? new Date(newest).toISOString() : 'unknown'}`);
  if (fixtures) log(`feed/fixtures.json: ${(fixtures.size / 1_048_576).toFixed(2)} MiB, updated ${fixtures.last_modified}`);
} catch (error) {
  rmSync(`${DIR}.staging`, { recursive: true, force: true });
  log(`snapshot fetch failed (${String(error).slice(0, 300)}) — build continues on engine data`);
  process.exit(0);
}
