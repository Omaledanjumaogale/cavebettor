#!/usr/bin/env node
/**
 * Competition-total backtest.
 *
 * Pulls finished matches for a set of football competitions from API-Football
 * (one cached request per league), compares each competition's realised mean
 * goals with the profile the engine uses, and scores the profile's 2.5-goal
 * over/under probability against what actually happened.
 *
 * The API key is read from .env.local and is never printed or written to the
 * cache. Without a key the script explains what to do and exits 0, so it can
 * sit outside CI without breaking builds.
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { scoringProfile } from '../../src/lib/engine/scoring';

const root = path.resolve(import.meta.dirname, '..', '..');
const cacheDir = path.join(root, '.cache', 'totals-backtest');
const season = Number(process.env.BACKTEST_SEASON ?? 2024);

const LEAGUES = [
  { id: 39, key: 'premier-league', name: 'Premier League' },
  { id: 40, key: 'championship', name: 'EFL Championship' },
  { id: 88, key: 'eredivisie', name: 'Eredivisie' },
  { id: 144, key: 'belgian', name: 'Belgian Pro League' },
  { id: 179, key: 'scottish', name: 'Scottish Premiership' },
  { id: 128, key: 'argentina', name: 'Liga Profesional Argentina' },
  { id: 71, key: 'brasileirao', name: 'Brasileirao Serie A' },
  { id: 399, key: 'npfl', name: 'Nigeria Premier Football League' }
];

function envValue(source: string, name: string): string | undefined {
  for (const line of source.split(/\r?\n/)) {
    const match = new RegExp('^' + name + '\\s*=\\s*(.*)$').exec(line.trim());
    if (match) return match[1].trim().replace(/^['"]|['"]$/g, '');
  }
  return undefined;
}

async function apiKey(): Promise<string | undefined> {
  if (process.env.API_FOOTBALL_KEY) return process.env.API_FOOTBALL_KEY;
  try {
    return envValue(await readFile(path.join(root, '.env.local'), 'utf8'), 'API_FOOTBALL_KEY');
  } catch {
    return undefined;
  }
}

function normalCdf(z: number): number {
  // Abramowitz & Stegun 7.1.26, plenty for a calibration report.
  const t = 1 / (1 + 0.2316419 * Math.abs(z));
  const d = 0.3989423 * Math.exp((-z * z) / 2);
  const p = d * t * (0.3193815 + t * (-0.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274))));
  return z > 0 ? 1 - p : p;
}

interface ResultRow {
  league: string;
  matches: number;
  actual: number;
  profile: number;
  overRate: number;
  modelOver: number;
  brier: number;
}

async function loadLeague(id: number, key: string): Promise<any[]> {
  await mkdir(cacheDir, { recursive: true });
  const cache = path.join(cacheDir, `league-${id}-season-${season}.json`);
  try {
    const parsed = JSON.parse(await readFile(cache, 'utf8'));
    if (Array.isArray(parsed)) return parsed;
  } catch {
    // Fetch below.
  }
  const url = new URL('https://v3.football.api-sports.io/fixtures');
  url.searchParams.set('league', String(id));
  url.searchParams.set('season', String(season));
  url.searchParams.set('status', 'FT');
  const response = await fetch(url, { headers: { 'x-apisports-key': key } });
  if (!response.ok) throw new Error(`league ${id}: HTTP ${response.status}`);
  const payload = await response.json() as { errors?: unknown; response?: any[] };
  const errors = payload.errors;
  if (errors && !Array.isArray(errors) && Object.keys(errors).length) throw new Error(`league ${id}: ${JSON.stringify(errors)}`);
  if (Array.isArray(errors) && errors.length) throw new Error(`league ${id}: ${JSON.stringify(errors)}`);
  const rows = Array.isArray(payload.response) ? payload.response : [];
  await writeFile(cache, JSON.stringify(rows));
  return rows;
}

async function main() {
  const key = await apiKey();
  if (!key) {
    console.log('No API_FOOTBALL_KEY found; set it in .env.local to run the historical backtest.');
    return;
  }
  const results: ResultRow[] = [];
  for (const league of LEAGUES) {
    let rows: any[];
    try {
      rows = await loadLeague(league.id, key);
    } catch (error) {
      console.warn(`! ${league.name}: ${error instanceof Error ? error.message : String(error)}`);
      continue;
    }
    const totals: number[] = [];
    for (const row of rows) {
      const home = Number(row?.goals?.home);
      const away = Number(row?.goals?.away);
      if (Number.isFinite(home) && Number.isFinite(away)) totals.push(home + away);
    }
    if (totals.length < 10) {
      console.warn(`! ${league.name}: only ${totals.length} completed matches, skipped`);
      continue;
    }
    const profile = scoringProfile('football', league.key, league.name);
    const actual = totals.reduce((sum, value) => sum + value, 0) / totals.length;
    const overRate = totals.filter((value) => value > 2.5).length / totals.length;
    const modelOver = 1 - normalCdf((2.5 - profile.total) / profile.sdTotal);
    const brier = totals.reduce((sum, value) => {
      const hit = value > 2.5 ? 1 : 0;
      return sum + (modelOver - hit) ** 2;
    }, 0) / totals.length;
    results.push({ league: league.name, matches: totals.length, actual, profile: profile.total, overRate, modelOver, brier });
  }

  if (!results.length) {
    console.error('No league data was available; the backtest did not run.');
    process.exitCode = 1;
    return;
  }

  console.log(`Competition-total backtest · season ${season} · finished matches only\n`);
  console.log('League'.padEnd(29) + 'N'.padStart(5) + 'Actual'.padStart(9) + 'Profile'.padStart(9) + 'Over 2.5'.padStart(10) + 'Model'.padStart(8) + 'Brier'.padStart(8));
  for (const row of results) {
    console.log(
      row.league.padEnd(29) +
      String(row.matches).padStart(5) +
      row.actual.toFixed(2).padStart(9) +
      row.profile.toFixed(2).padStart(9) +
      `${(row.overRate * 100).toFixed(1)}%`.padStart(10) +
      `${(row.modelOver * 100).toFixed(1)}%`.padStart(8) +
      row.brier.toFixed(3).padStart(8)
    );
  }
  const meanError = results.reduce((sum, row) => sum + Math.abs(row.actual - row.profile), 0) / results.length;
  const meanBrier = results.reduce((sum, row) => sum + row.brier, 0) / results.length;
  console.log(`\nMean absolute profile error: ${meanError.toFixed(2)} goals`);
  console.log(`Mean Brier score at 2.5: ${meanBrier.toFixed(3)} (coin flip = 0.250)`);
  // The brief's directional claim: the Dutch/Belgian/Scottish group must score
  // more than the Argentine/Brazilian/Nigerian group in the same season.
  const hot = results.filter((row) => ['Eredivisie', 'Belgian Pro League', 'Scottish Premiership'].includes(row.league));
  const cold = results.filter((row) => ['Liga Profesional Argentina', 'Brasileirao Serie A', 'Nigeria Premier Football League'].includes(row.league));
  if (hot.length && cold.length) {
    const hotMean = hot.reduce((sum, row) => sum + row.actual, 0) / hot.length;
    const coldMean = cold.reduce((sum, row) => sum + row.actual, 0) / cold.length;
    console.log(`High-scoring group ${hotMean.toFixed(2)} vs low-scoring group ${coldMean.toFixed(2)} goals per match`);
    if (hotMean <= coldMean) {
      console.error('✗ The realised totals do not support the high/low competition split.');
      process.exitCode = 1;
    }
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
