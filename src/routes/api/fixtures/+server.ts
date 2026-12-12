import { json } from '@sveltejs/kit';
// (No engine import: simulated fixtures are admin-only test data.)
import { getPrediction, getPredictionSummary } from '#lib/engine/predictions';
import { fixtureLeague, homeTeam, awayTeam } from '#lib/data/registry';
import { mergedFixtures } from '#lib/server/feed';
import { readBoardPredictions } from '#lib/server/board';
import type { RequestHandler } from './$types';

export const prerender = false;

/**
 * GET /api/fixtures?sport=football&league=…&status=live&q=arsenal&limit=50
 *
 * The cross-platform fixture feed (PulseOdds' peer bridge consumes this).
 * It previously served only the local engine catalogue — simulated fixtures
 * with invented scores — while the boards rendered the real provider feed.
 * It now serves the same merged provider universe the boards use, with
 * frozen bundle predictions where available, so sister platforms project
 * the same real slate. The engine catalogue remains only as the explicit
 * fallback when no provider data has been collected yet.
 */

const SPORT_ALIASES: Record<string, string> = {
  soccer: 'football',
  hockey: 'icehockey',
  'ice hockey': 'icehockey',
  nhl: 'icehockey',
  mlb: 'baseball'
};

const HEADERS = {
  // Public board data, identical for every caller: let the edge hold it for
  // two minutes so a cold isolate rarely pays the feed parse at all.
  'cache-control': 'public, max-age=120, s-maxage=300, stale-while-revalidate=600',
  'access-control-allow-origin': '*',
  'access-control-allow-methods': 'GET, OPTIONS'
};

/** How many on-demand prediction passes one request may burn. */
const COMPUTE_BUDGET = 80;

export const GET: RequestHandler = async ({ url }) => {
  const p = url.searchParams;
  const sportRaw = (p.get('sport') ?? '').toLowerCase();
  const sport = SPORT_ALIASES[sportRaw] ?? sportRaw;
  const league = p.get('league');
  const status = p.get('status');
  const q = (p.get('q') ?? '').toLowerCase();
  const limit = Math.min(500, Math.max(1, Number(p.get('limit') ?? 100) || 100));

  // Real provider fixtures ONLY. The simulated engine slate must never be
  // served here — peer apps (PulseOdds/PuntersEdge) consume this feed as
  // ground truth. An empty provider window returns an honest empty board.
  const wire = await mergedFixtures().catch(() => null);
  const source = 'provider';
  const universe = wire?.fixtures ?? [];

  const filtered = universe.filter((f) => {
    if (sport && sport !== 'all' && f.sport !== sport) return false;
    if (league && league !== 'all' && f.leagueId !== league && fixtureLeague(f).name.toLowerCase() !== league.toLowerCase()) return false;
    if (status === 'live' && f.status !== 'live' && f.status !== 'halftime') return false;
    if (status === 'upcoming' && f.status !== 'scheduled') return false;
    if (status === 'finished' && f.status !== 'finished') return false;
    if (q) {
      const hay = `${homeTeam(f).name} ${awayTeam(f).name} ${fixtureLeague(f).name}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  // Live first, then upcoming by kick-off, then finished newest-first: a
  // consumer asking for "the next 300" gets matches that matter now.
  const rank = (s: string) => (s === 'live' || s === 'halftime' ? 0 : s === 'scheduled' ? 1 : s === 'postponed' ? 3 : 2);
  filtered.sort((a, b) => {
    const byRank = rank(a.status) - rank(b.status);
    if (byRank !== 0) return byRank;
    const ka = +new Date(a.kickoff);
    const kb = +new Date(b.kickoff);
    return a.status === 'finished' ? kb - ka : ka - kb;
  });

  const slice = filtered.slice(0, limit);

  // Frozen bundle predictions answer the playable majority with chunk reads;
  // on-demand pricing is budgeted so one cold request cannot breach the CPU
  // allowance (the 503 this endpoint used to risk).
  const precomputed = source === 'provider' ? await readBoardPredictions(slice.map((f) => f.id)) : new Map();
  let computed = 0;

  const fixtures = slice.map((f) => {
    const hit = precomputed.get(f.id);
    let probabilities: unknown = hit?.probabilities ?? null;
    let confidence: unknown = hit?.confidence ?? null;
    let valueBets: unknown = hit?.valueBets?.slice(0, 2) ?? [];
    let recommended: unknown = hit?.recommended ?? null;
    if (!hit && computed < COMPUTE_BUDGET) {
      computed += 1;
      const prediction = getPredictionSummary(f);
      probabilities = prediction.probabilities;
      confidence = prediction.confidence;
      valueBets = prediction.valueBets.slice(0, 2);
      recommended = prediction.recommended;
    }
    return {
      fixture: f,
      league: fixtureLeague(f),
      home: homeTeam(f),
      away: awayTeam(f),
      probabilities,
      confidence,
      valueBets,
      recommended
    };
  });

  return json({ count: fixtures.length, source, fixtures }, { headers: HEADERS });
};

export const OPTIONS: RequestHandler = async () =>
  new Response(null, {
    status: 204,
    headers: {
      'access-control-allow-origin': '*',
      'access-control-allow-methods': 'GET, OPTIONS',
      'access-control-allow-headers': 'content-type'
    }
  });
