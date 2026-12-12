#!/usr/bin/env node
/**
 * Build the board bundle: precomputed kickoff-ordered prediction chunks.
 *
 * Predictions are frozen pre-match calls by design, so they can be computed
 * once here — in Node, with no CPU ceiling — and uploaded to R2 for the
 * runtime to read. A board page then serves one ~600 KB chunk instead of
 * parsing a 2 MB feed and pricing dozens of fixtures inside a Workers
 * invocation (the source of the intermittent 500s).
 *
 * Layout in R2 (cache-envelope JSON, keys under cavebettor/):
 *   boards/manifest.json  { generatedAt, ids[], days[], pageSize }
 *   boards/chunk-000.json { rows: [{ fixture, prediction }], teams, leagues }
 *
 * Runs after the R2 snapshot fetch; skips gracefully without credentials so
 * local builds and CI without secrets still succeed on engine data.
 */
import { existsSync, readFileSync, mkdirSync, writeFileSync } from 'node:fs';

if (existsSync('.env.local')) {
  for (const line of readFileSync('.env.local', 'utf8').split(/\r?\n/)) {
    const match = line.match(/^([A-Z0-9_]+)=(.*)$/);
    if (match && !process.env[match[1]]) process.env[match[1]] = match[2].replace(/^['"]|['"]$/g, '');
  }
}

const ACCOUNT = process.env.CLOUDFLARE_ACCOUNT_ID || '';
const TOKEN = process.env.CLOUDFLARE_API_TOKEN || process.env.CF_TOKEN || '';
const BUCKET = process.env.CAVEBETTOR_R2_BUCKET || 'cavebettor-data';
const API = `https://api.cloudflare.com/client/v4/accounts/${ACCOUNT}/r2/buckets/${BUCKET}/objects`;
const FEED_PATH = '.build-cache/cavebettor/feed/fixtures.json';
// 25 rows per chunk (~180 KB): a cold isolate parses ONE chunk to serve a
// 24-row board slice. At 100 rows the parse alone (~700 KB) could breach the
// Workers CPU allowance and intermittently 1102 (503) the board.
const CHUNK_SIZE = 25;

function log(message) {
  console.log(`[board-bundle] ${message}`);
}

if (!existsSync(FEED_PATH)) {
  log('no seeded feed snapshot — skipping bundle build');
  process.exit(0);
}

const doc = JSON.parse(readFileSync(FEED_PATH, 'utf8'));
const raw = doc.value ?? doc;
const fixtures = Array.isArray(raw) ? raw : raw.fixtures ?? [];

const { registerTeam, registerLeague } = await import('../src/lib/data/registry.ts');
if (!Array.isArray(raw) && raw.teams) for (const team of Object.values(raw.teams)) registerTeam(team);
if (!Array.isArray(raw) && raw.leagues) for (const league of Object.values(raw.leagues)) registerLeague(league);

const { getPredictionSummary, summarisePrediction } = await import('../src/lib/engine/predictions.ts');

const now = Date.now();
const playable = fixtures.filter((f) => f.status !== 'finished' && f.status !== 'postponed' && +new Date(f.kickoff) > now - 3 * 3_600_000);
playable.sort((a, b) => +new Date(a.kickoff) - +new Date(b.kickoff));

log(`computing predictions for ${playable.length} playable fixtures…`);
const started = performance.now();
const rows = [];
for (const fixture of playable) {
  try {
    // Attach the exact team/league records from the snapshot dictionary —
    // compact fixtures carry only ids, so without this the chunk rows could
    // not resolve names at read time and the boards rendered identifiers.
    fixture.homeTeam = raw.teams?.[fixture.homeId] ?? fixture.homeTeam;
    fixture.awayTeam = raw.teams?.[fixture.awayId] ?? fixture.awayTeam;
    fixture.league = raw.leagues?.[fixture.leagueId] ?? fixture.league;
    const prediction = summarisePrediction(getPredictionSummary(fixture));
    rows.push({ fixture, prediction });
  } catch (error) {
    log(`  skipped ${fixture.id}: ${error?.message ?? error}`);
  }
}
log(`computed in ${Math.round(performance.now() - started)}ms`);

const slimRec = (rec) =>
  rec
    ? {
        selection: rec.selection,
        market: rec.market,
        marketId: rec.marketId ?? null,
        odds: rec.odds,
        modelProbability: rec.modelProbability,
        edge: rec.edge,
        confidence: rec.confidence,
        stakeNgn: rec.stakeNgn ?? 0,
        kellyStake: rec.kellyStake ?? 0,
        risk: rec.risk ?? null
      }
    : null;

/** The cross-platform prediction shape: everything a sister platform needs
 * to strength-blend its own model with CaveBettor's frozen call, nothing it
 * cannot honour. */
function slimPrediction(p) {
  return {
    probabilities: p.probabilities,
    confidence: p.confidence,
    edge: p.edge,
    expectedGoals: p.expectedGoals ?? null,
    expectedPoints: p.expectedPoints ?? null,
    over15: p.over15 ?? null,
    over25: p.over25 ?? null,
    over35: p.over35 ?? null,
    bothTeamsScore: p.bothTeamsScore ?? null,
    recommended: slimRec(p.recommended),
    recommendations: (p.recommendations ?? []).slice(0, 3).map(slimRec),
    valueBets: (p.valueBets ?? []).slice(0, 4),
    topScorelines: (p.topScorelines ?? []).slice(0, 3),
    insights: (p.insights ?? []).slice(0, 3)
  };
}

const sharedBySport = {};
const chunks = [];
for (let i = 0; i < rows.length; i += CHUNK_SIZE) {
  const slice = rows.slice(i, i + CHUNK_SIZE);
  const teams = {};
  const leagues = {};
  for (const row of slice) {
    const f = row.fixture;
    if (f.homeTeam) teams[f.homeTeam.id] = f.homeTeam;
    if (f.awayTeam) teams[f.awayTeam.id] = f.awayTeam;
    if (f.league) leagues[f.league.id] = f.league;
    // Nameless records must never ship: resolve from the snapshot dictionary
    // (already attached above) and fail loudly in the log otherwise.
    if (!f.homeTeam || !f.awayTeam || !f.league) {
      log(`  WARNING ${f.id}: unresolved team/league records (home=${!!f.homeTeam}, away=${!!f.awayTeam}, league=${!!f.league})`);
    }
    // Keep every small scalar the detail/analysis surfaces render (venue,
    // round, periods, officials, source) so a bundle-served analysis page is
    // complete, not just named. Bulky arrays (stats, lineups) stay out.
    row.fixture = {
      id: f.id,
      sport: f.sport,
      leagueId: f.leagueId,
      homeId: f.homeId,
      awayId: f.awayId,
      kickoff: f.kickoff,
      status: f.status,
      score: f.score ?? { home: 0, away: 0 },
      minute: f.minute ?? null,
      period: f.period ?? '',
      periods: f.periods ?? null,
      venue: f.venue ?? '',
      round: f.round ?? '',
      officials: f.officials ?? null,
      source: f.source ?? 'api-football',
      finishedAt: f.finishedAt ?? null
    };
  }
  chunks.push({ rows: slice, teams, leagues });

  // ── Shared distribution documents (consumed by PuntersEdge & PulseOdds) ──
  // One doc per sport: slim fixtures + exact team/league dictionaries + a
  // slimmed frozen prediction per fixture. Served publicly by
  // GET /api/shared/fixtures?sport=… so sister platforms project the SAME
  // real slate instead of their own stale snapshots.
  for (const row of slice) {
    const f = row.fixture;
    const doc = sharedBySport[f.sport] ??= { fixtures: [], predictions: {}, teams: {}, leagues: {} };
    doc.fixtures.push(f);
    doc.predictions[f.id] = slimPrediction(row.prediction);
    if (teams[f.homeId]) doc.teams[f.homeId] = teams[f.homeId];
    if (teams[f.awayId]) doc.teams[f.awayId] = teams[f.awayId];
    if (leagues[f.leagueId]) doc.leagues[f.leagueId] = leagues[f.leagueId];
  }
}

const dayKey = (iso) => {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Africa/Lagos',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).formatToParts(new Date(iso));
  const part = (type) => parts.find((p) => p.type === type)?.value ?? '';
  return `${part('year')}-${part('month')}-${part('day')}`;
};

const manifest = {
  generatedAt: new Date().toISOString(),
  pageSize: CHUNK_SIZE,
  ids: rows.map((row) => row.fixture.id),
  // Fixtures carrying at least one value bet, frozen at build time. The
  // value-board filter intersects against this set instead of pricing every
  // filtered fixture inside a Worker invocation (the cold-isolate 1102).
  valueIds: rows.filter((row) => (row.prediction?.valueBets?.length ?? 0) > 0).map((row) => row.fixture.id),
  days: [...new Set(rows.map((row) => dayKey(row.fixture.kickoff)))].sort()
};

if (!ACCOUNT || !TOKEN) {
  log('no R2 credentials — writing chunks locally only');
} else {
  log('uploading to R2…');
}

const envelope = (value) => JSON.stringify({ value, storedAt: Date.now(), expiresAt: Date.now() + 8 * 3_600_000 });
const localDir = '.build-cache/cavebettor/boards';
mkdirSync(localDir, { recursive: true });

// Keys are WITHOUT extension: readCache derives its R2 path as
// `cavebettor/<key>.json`, so uploading must not append another .json.
async function put(key, body) {
  const localPath = `${localDir}/${key.replace('boards/', 'boards-')}`;
  mkdirSync(localPath.slice(0, localPath.lastIndexOf('/')), { recursive: true });
  writeFileSync(localPath, body);
  if (!ACCOUNT || !TOKEN) return;
  const res = await fetch(`${API}/${encodeURIComponent(`cavebettor/${key}.json`)}`, {
    method: 'PUT',
    headers: { authorization: `Bearer ${TOKEN}`, 'content-type': 'application/json' },
    body
  });
  if (!res.ok) throw new Error(`PUT ${key} failed: ${res.status} ${await res.text()}`);
}

await put('boards/manifest', envelope(manifest));
for (let i = 0; i < chunks.length; i += 1) {
  await put(`boards/chunk-${String(i).padStart(3, '0')}`, envelope(chunks[i]));
}

// Publish the cross-platform shared docs + index (PuntersEdge / PulseOdds
// read these via GET /api/shared/fixtures).
const sharedIndex = [];
for (const [sport, doc] of Object.entries(sharedBySport)) {
  const body = envelope({ generatedAt: manifest.generatedAt, sport, count: doc.fixtures.length, ...doc });
  await put(`shared/${sport}`, body);
  sharedIndex.push({ sport, count: doc.fixtures.length, bytes: body.length });
}
await put('shared/index', envelope({ generatedAt: manifest.generatedAt, sports: sharedIndex }));
log(`shared docs: ${sharedIndex.map((s) => `${s.sport}=${s.count}`).join(', ')}`);
log(`done: ${chunks.length} chunks, ${rows.length} predictions, days: ${manifest.days.length}`);
