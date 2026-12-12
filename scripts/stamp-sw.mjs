#!/usr/bin/env node
/**
 * Stamp the service-worker cache version with the deployed commit.
 *
 * static/sw.js declares a hardcoded VERSION ('cb-v3'). If the file bytes
 * never change, browsers never notice an update: the old service worker
 * keeps controlling tabs after a deploy, its precached offline shell points
 * at chunk URLs that no longer exist, and the app degrades into the 500
 * "tunnel" page on slow connections instead of updating. Rewriting VERSION
 * per build makes every deploy a real SW update (install -> skipWaiting ->
 * activate -> old caches deleted -> clients claimed).
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const swPath = path.join(root, '.svelte-kit/cloudflare/sw.js');
const buildInfoPath = path.join(root, '.svelte-kit/cloudflare/build-info.json');

if (!existsSync(swPath)) {
  console.error('✗ sw.js missing from build output — run vite build first.');
  process.exit(1);
}
const commit = existsSync(buildInfoPath)
  ? (JSON.parse(readFileSync(buildInfoPath, 'utf8')).commit ?? '').slice(0, 8)
  : '';
if (!commit) {
  console.error('✗ build-info.json has no commit — cannot stamp the service worker.');
  process.exit(1);
}

const source = readFileSync(swPath, 'utf8');
const stamped = source.replace(/const VERSION = '[^']+';/, `const VERSION = 'cb-${commit}';`);
if (stamped === source) {
  console.error("✗ Could not find the VERSION declaration in sw.js — stamp aborted (the service worker would silently stop updating).");
  process.exit(1);
}
writeFileSync(swPath, stamped);
console.log(`✓ service worker stamped cb-${commit}`);
