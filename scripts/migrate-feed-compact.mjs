#!/usr/bin/env node
/**
 * One-off migration: rewrite the R2 feed in the compact v2 format.
 *
 * The feed used to embed full team/league objects on every fixture (72% of
 * the bytes). The runtime now expects `{ v: 2, fixtures, teams, leagues }` —
 * this script compacts the current objects in place so production reads stay
 * inside the Workers CPU budget before the next scheduled collection.
 *
 * Usage: node scripts/migrate-feed-compact.mjs   (needs CLOUDFLARE_* env or .env.local)
 */
import { existsSync, readFileSync } from 'node:fs';

// This script runs outside Vite, so it does not see .env.local automatically.
try {
  if (existsSync('.env.local')) {
    for (const line of readFileSync('.env.local', 'utf8').split(/\r?\n/)) {
      const match = line.match(/^([A-Z0-9_]+)=(.*)$/);
      if (match && !process.env[match[1]]) process.env[match[1]] = match[2].replace(/^['"]|['"]$/g, '');
    }
  }
} catch {
  /* env file unreadable — real env vars still apply */
}

const ACCOUNT = process.env.CLOUDFLARE_ACCOUNT_ID || '';
const TOKEN = process.env.CLOUDFLARE_API_TOKEN || process.env.CF_TOKEN || '';
const BUCKET = process.env.CAVEBETTOR_R2_BUCKET || 'cavebettor-data';
const API = `https://api.cloudflare.com/client/v4/accounts/${ACCOUNT}/r2/buckets/${BUCKET}/objects`;

function log(message) {
  console.log(`[feed-compact] ${message}`);
}

async function getObject(key) {
  const res = await fetch(`${API}/${encodeURIComponent(key)}`, {
    headers: { authorization: `Bearer ${TOKEN}` }
  });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`GET ${key} failed: ${res.status}`);
  return res.json();
}

async function putObject(key, body) {
  const res = await fetch(`${API}/${encodeURIComponent(key)}`, {
    method: 'PUT',
    headers: { authorization: `Bearer ${TOKEN}`, 'content-type': 'application/json' },
    body
  });
  if (!res.ok) throw new Error(`PUT ${key} failed: ${res.status} ${await res.text()}`);
}

function compact(fixtures) {
  const teams = {};
  const leagues = {};
  const slim = fixtures.map((fixture) => {
    const { homeTeam, awayTeam, league, ...rest } = fixture;
    if (homeTeam) teams[homeTeam.id] = homeTeam;
    if (awayTeam) teams[awayTeam.id] = awayTeam;
    if (league) leagues[league.id] = league;
    return rest;
  });
  return { v: 2, fixtures: slim, teams, leagues };
}

async function migrate(key) {
  const doc = await getObject(key);
  if (!doc) {
    log(`${key}: absent — skipped`);
    return;
  }
  const value = doc.value ?? doc;
  if (value && typeof value === 'object' && !Array.isArray(value) && value.v === 2) {
    log(`${key}: already compact (${value.fixtures.length} fixtures) — skipped`);
    return;
  }
  const fixtures = Array.isArray(value) ? value : value?.fixtures ?? [];
  const out = compact(fixtures);
  const before = JSON.stringify(value).length;
  const after = JSON.stringify(out).length;
  await putObject(key, JSON.stringify({ value: out, storedAt: new Date().toISOString() }));
  log(`${key}: ${fixtures.length} fixtures, ${Math.round(before / 1024)} KB → ${Math.round(after / 1024)} KB`);
}

await migrate('cavebettor/feed/fixtures.json');
await migrate('cavebettor/feed/live.json');
log('done');
