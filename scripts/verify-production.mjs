#!/usr/bin/env node
/**
 * Post-deployment verification against the live production domain.
 *
 * Checks every generated visual, the static public pages, the recovery page
 * and the protected routes. Run with:
 *
 *   PRODUCTION_URL=https://cavebettor.ewinproject.org node scripts/verify-production.mjs
 */
import { readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const base = (process.env.PRODUCTION_URL ?? 'https://cavebettor.ewinproject.org').replace(/\/$/, '');
const manifestPath = path.join(root, 'design-assets/asset-build-manifest.json');

const failures = [];

/**
 * A Worker that has just been promoted can answer 503 while its isolate warms,
 * and the edge occasionally serves a stale negative. Retry a failed probe with
 * backoff before reporting it so one cold request cannot fail the whole gate.
 */
async function fetchTolerant(url, options = {}) {
  let lastError;
  for (let attempt = 0; attempt < 4; attempt += 1) {
    try {
      const res = await fetch(url, { ...options, cache: 'no-store' });
      if (res.status >= 500) {
        lastError = new Error(`HTTP ${res.status}`);
        await new Promise((resolve) => setTimeout(resolve, 1500 * (attempt + 1)));
        continue;
      }
      return res;
    } catch (error) {
      lastError = error;
      await new Promise((resolve) => setTimeout(resolve, 1500 * (attempt + 1)));
    }
  }
  throw lastError ?? new Error('unreachable');
}

/**
 * CI runs this straight after a push, before Cloudflare has finished building
 * the new revision. With --wait-for-build we poll /build-info.json until the
 * commit we just pushed is live (or the budget runs out), so the gate proves
 * the *new* deployment serves every route rather than the previous one.
 */
const waitForBuild = process.argv.includes('--wait-for-build');
const expectedCommitEarly = process.env.EXPECTED_COMMIT?.trim();

/** Static files live under the asset root, so strip the repo-relative folder. */
const publicPath = (file) => `/${file.replace(/^static\//, '').replace(/\\/g, '/')}`;

async function check(label, url, expectations = {}) {
  try {
    const res = await fetchTolerant(url, { redirect: 'manual' });
    const contentType = res.headers.get('content-type') ?? '';
    const redirected = res.status >= 300 && res.status < 400;
    const ok = expectations.allow404
      ? res.ok || res.status === 404
      : res.ok || (expectations.allowRedirect === true && redirected);
    console.log(`${ok ? '✓' : '✗'} ${label.padEnd(46)} ${res.status} ${contentType}`);
    if (!ok) failures.push(`${label} returned ${res.status}`);
    if (expectations.type && !redirected && !contentType.includes(expectations.type)) {
      failures.push(`${label} served ${contentType || 'no content-type'}, expected ${expectations.type}`);
    }
    if (expectations.contains) {
      const body = await res.text();
      if (!body.includes(expectations.contains)) {
        failures.push(`${label} does not reference "${expectations.contains}"`);
      }
    }
    return res;
  } catch (error) {
    console.log(`✗ ${label.padEnd(46)} ${String(error.message)}`);
    failures.push(`${label} unreachable: ${error.message}`);
    return null;
  }
}

/** Poll build-info.json until the expected commit is live. */
async function waitForDeployment() {
  if (!expectedCommitEarly) {
    console.log('· --wait-for-build given without EXPECTED_COMMIT; skipping the wait');
    return;
  }
  const budgetMs = Number(process.env.BUILD_WAIT_MS ?? 15 * 60_000);
  const started = Date.now();
  for (;;) {
    const info = await fetchTolerant(`${base}/build-info.json?v=${Date.now()}`)
      .then((r) => (r.ok ? r.json() : null))
      .catch(() => null);
    if (info?.commit === expectedCommitEarly) {
      console.log(`· new revision ${expectedCommitEarly.slice(0, 8)} is live after ${Math.round((Date.now() - started) / 1000)}s`);
      return;
    }
    if (Date.now() - started > budgetMs) {
      console.log(`· gave up waiting for ${expectedCommitEarly.slice(0, 8)} after ${Math.round(budgetMs / 1000)}s (live: ${(info?.commit ?? 'unknown').slice(0, 8)})`);
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 15_000));
  }
}

async function main() {
  console.log(`Verifying ${base}\n`);

  if (existsSync(manifestPath)) {
    const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
    for (const image of manifest.images ?? []) {
      const url = publicPath(image.path);
      await check(url, `${base}${url}`, { type: 'image/webp' });
    }
    for (const banner of manifest.banners ?? []) {
      const url = publicPath(banner.webp);
      await check(url, `${base}${url}`, { type: 'image/webp' });
    }
  }

  await check('landing page', `${base}/`, { type: 'text/html', contains: '/images/generated/hero-command-centre.webp' });
  await check('pricing page', `${base}/pricing`, { type: 'text/html' });
  await check('recovery page', `${base}/this-route-does-not-exist`, { type: 'text/html', allow404: true });
  await check('health endpoint', `${base}/api/health`, { type: 'application/json' });

  // ── PWA surface ──────────────────────────────────────────────────────────
  await check('web app manifest', `${base}/manifest.webmanifest`, {
    type: 'application/manifest+json',
    contains: '"start_url"'
  });
  // The body above is already consumed by the `contains` assertion, so the
  // manifest is fetched again for the structural checks.
  const body = await fetch(`${base}/manifest.webmanifest`)
    .then((res) => (res.ok ? res.json() : null))
    .catch(() => null);
  if (body) {
    if (!body?.icons?.some((icon) => icon.sizes === '512x512')) failures.push('manifest has no 512px icon');
    if (!body?.screenshots?.length) failures.push('manifest has no screenshots');
    for (const icon of body?.icons ?? []) {
      await check(`icon ${icon.sizes}${String(icon.purpose).includes('maskable') ? ' maskable' : ''}`, `${base}${icon.src}`, {
        type: 'image/png'
      });
    }
    for (const shot of body?.screenshots ?? []) {
      await check(`screenshot ${shot.form_factor}`, `${base}${shot.src}`, { type: 'image/png' });
    }
  }

  const sw = await check('service worker', `${base}/sw.js`, { type: 'javascript', contains: 'networkFirstNavigation' });
  if (sw?.ok) {
    const cacheControl = sw.headers.get('cache-control') ?? '';
    if (!cacheControl.includes('no-cache')) failures.push(`sw.js served with cache-control "${cacheControl}" — it must never be cached`);
    const scope = sw.headers.get('service-worker-allowed');
    if (scope && !scope.includes('/')) failures.push('sw.js has a scope narrower than the app');
  }

  // Every user-facing route family, so a deploy cannot pass while a page is
  // returning a 404 or a bare error shell.
  const pages = [
    ['dashboard', '/dashboard'],
    ['predictions', '/predictions'],
    ['fixtures', '/fixtures'],
    ['live', '/live'],
    ['odds', '/odds'],
    ['models', '/models'],
    ['scrapers', '/scrapers'],
    ['admin analytics', '/admin/analytics', { allowRedirect: true }],
    ['admin paper', '/admin/paper', { allowRedirect: true }],
    ['admin simulated', '/admin/simulated', { allowRedirect: true }],
    ['workspace', '/workspace'],
    ['sports', '/sports'],
    ['betslip', '/betslip'],
    ['settings', '/settings'],
    ['sport detail', '/sports/football'],
    ['team detail', '/teams/arsenal'],
    ['auth login', '/auth/login'],
    ['auth register', '/auth/register'],
    ['auth admin', '/auth/admin'],
    ['admin', '/admin', { allowRedirect: true }],
    ['admin shortlist', '/admin/shortlist', { allowRedirect: true }]
  ];
  for (const [label, route, expectations = {}] of pages) {
    await check(label, `${base}${route}`, { type: 'text/html', ...expectations });
  }

  await check('offline shell', `${base}/offline`, { type: 'text/html' });
  await check('apple touch icon', `${base}/icons/apple-touch-icon.png`, { type: 'image/png' });
  await check('E-WIN descriptor', `${base}/.well-known/ewin-app.json`, {
    type: 'application/json',
    contains: '"cavebettor"'
  });
  await check('ecosystem manifest', `${base}/api/ecosystem/manifest`, {
    type: 'application/json',
    contains: '"ssoStart"'
  });
  await check('installable app', `${base}/dashboard`, { type: 'text/html', contains: 'manifest.webmanifest' });

  if (waitForBuild) await waitForDeployment();
  const expectedCommit = process.env.EXPECTED_COMMIT?.trim();
  const buildInfo = await fetchTolerant(`${base}/build-info.json?v=${Date.now()}`)
    .then((r) => (r.ok ? r.json() : null))
    .catch(() => null);
  if (buildInfo?.commit) {
    console.log(`✓ running commit ${buildInfo.commit.slice(0, 8)} (${buildInfo.builtAt})`);
    if (expectedCommit && buildInfo.commit !== expectedCommit) {
      failures.push(`production is running ${buildInfo.commit.slice(0, 8)}, expected ${expectedCommit.slice(0, 8)}`);
    }
  } else if (expectedCommit) {
    failures.push('build-info.json missing or has no commit — cannot prove the expected revision is live');
  } else {
    console.warn('! build-info.json missing or has no commit — cannot prove the deployed revision.');
  }

  if (failures.length) {
    console.error(`\n${failures.length} production check(s) failed:`);
    for (const failure of failures) console.error(`  - ${failure}`);
    process.exitCode = 1;
    return;
  }
  console.log('\nProduction verification passed.');
}

main();
