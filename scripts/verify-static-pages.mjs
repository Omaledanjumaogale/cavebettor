#!/usr/bin/env node
/**
 * Build-time guard for the static-first delivery model.
 *
 * Fails the pipeline when a public page that must be served as a static HTML
 * file is missing from the build output, and reports which routes stay
 * dynamic (and therefore still require the Worker).
 */
import { existsSync } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const output = path.join(root, '.svelte-kit/cloudflare');

// Every page that carries `export const prerender = true` must appear here.
// Their HTML is emitted into the asset directory; the Worker-first rules in
// wrangler.toml decide when a request needs the live load.
const STATIC_PAGES = [
  { path: '/', file: 'index.html' },
  { path: '/pricing', file: 'pricing.html' },
  { path: '/offline', file: 'offline.html' },
  { path: '/dashboard', file: 'dashboard.html' },
  { path: '/predictions', file: 'predictions.html' },
  { path: '/fixtures', file: 'fixtures.html' },
  { path: '/live', file: 'live.html' },
  { path: '/odds', file: 'odds.html' },
  { path: '/models', file: 'models.html' },
  { path: '/scrapers', file: 'scrapers.html' },
  { path: '/analytics', file: 'analytics.html' },
  { path: '/paper', file: 'paper.html' },
  { path: '/workspace', file: 'workspace.html' },
  { path: '/sports', file: 'sports.html' },
  { path: '/betslip', file: 'betslip.html' },
  { path: '/settings', file: 'settings.html' }
];

const DYNAMIC_ROUTES = [
  '/api/*',
  '/auth/*',
  '/admin',
  '/admin/*',
  '/fixtures/*',
  '/teams/*',
  '/sports/*'
];

async function main() {
  if (!existsSync(output)) {
    console.error(`✗ Build output ${path.relative(root, output)} is missing — run \`npm run build\` first.`);
    process.exitCode = 1;
    return;
  }

  const errors = [];
  for (const page of STATIC_PAGES) {
    const file = path.join(output, page.file);
    if (!existsSync(file)) {
      errors.push(`Static page ${page.path} was not produced (expected ${path.relative(root, file)}).`);
      continue;
    }
    const html = await readFile(file, 'utf8');
    if (!/<html/i.test(html)) errors.push(`${page.file} does not look like an HTML document.`);
    const size = (await stat(file)).size;
    console.log(`✓ ${page.path.padEnd(22)} → ${page.file} (${(size / 1024).toFixed(1)} kB)`);
  }

  // Pages builds emit _routes.json. Worker builds use the [assets] block in
  // wrangler.toml instead, so either delivery contract is acceptable as long
  // as the asset directory and Worker-first rules are present.
  const routesFile = path.join(output, '_routes.json');
  if (existsSync(routesFile)) {
    const routes = JSON.parse(await readFile(routesFile, 'utf8'));
    const excluded = (routes.exclude ?? []).join(' ');
    for (const page of STATIC_PAGES) {
      if (!excluded.includes(page.file.replace('.html', '')) && !excluded.includes(page.path)) {
        warnings.push(`_routes.json does not exclude ${page.path} from Function invocation.`);
      }
    }
    console.log(`✓ _routes.json excludes ${routes.exclude?.length ?? 0} path pattern(s) from Functions.`);
  } else {
    const workerConfig = path.join(root, 'wrangler.toml');
    if (!existsSync(workerConfig)) {
      errors.push('Neither _routes.json nor wrangler.toml was generated — the asset routing contract is missing.');
    } else {
      const config = await readFile(workerConfig, 'utf8');
      if (!/^\[assets\]/m.test(config) || !/^directory\s*=\s*"\.svelte-kit\/cloudflare"/m.test(config)) {
        errors.push('wrangler.toml does not declare the [assets] directory for the Worker build.');
      } else {
        const workerFirst = config.match(/^run_worker_first\s*=\s*\[([\s\S]*?)\]/m)?.[1];
        const count = workerFirst ? [...workerFirst.matchAll(/"([^"]+)"/g)].length : 0;
        console.log(`✓ wrangler.toml declares the Worker asset directory (${count} Worker-first route pattern(s)).`);
      }
    }
  }

  for (const warning of warnings) console.warn(`! ${warning}`);
  if (errors.length) {
    for (const error of errors) console.error(`✗ ${error}`);
    console.error(`\n${errors.length} static-delivery problem(s).`);
    process.exitCode = 1;
    return;
  }

  console.log(`\nStatic pages (${STATIC_PAGES.length}): ${STATIC_PAGES.map((p) => p.path).join(', ')}`);
  console.log(`Dynamic (Worker-backed): ${DYNAMIC_ROUTES.join(', ')}`);
}

const warnings = [];
main();
