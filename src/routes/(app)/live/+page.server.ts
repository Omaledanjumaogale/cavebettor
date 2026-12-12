import { SPORTS } from '#lib/data/catalog';
import { fixtureLeague, resolveTeam } from '#lib/data/registry';
import { getPredictionSummary } from '#lib/engine/predictions';
import { readBoardPredictions } from '#lib/server/board';
import { readSnapshot } from '#lib/server/live';
import { feedMeta, pageFixtureUniverse } from '#lib/server/feed';
import { FINISHED_TTL_MS, partitionFixtures } from '#lib/server/lifecycle';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async () => {
  const [universe, liveSnapshot, meta] = await Promise.all([
    pageFixtureUniverse(),
    readSnapshot<any>('live'),
    feedMeta()
  ]);

  const fixtures = universe.fixtures;
  const fromFeed = universe.source === 'provider';

  // Real collected fixtures always win. The Convex snapshot is a fallback for a
  // cold cache, and the last resort is the local engine so the page never 500s.
  let liveRows: any[];
  let recentRows: any[];
  let upcomingRows: any[];
  let origin: 'provider' | 'convex' | 'engine';
  /** Every in-play fixture, including the ones the desk does not render. */
  let liveTotal = 0;

  if (fromFeed) {
    origin = 'provider';
    // One source of truth for the buckets: nothing that can no longer be in
    // play reaches the live list, and results are capped to the retention
    // window so a purged match can never reappear here.
    const buckets = partitionFixtures(fixtures);
    // Live desk stays inside the invocation CPU budget: price at most the
    // 40 nearest kick-offs in play, newest results and next kick-offs.
    liveTotal = buckets.live.length;
    liveRows = buckets.live.slice(0, 40);
    recentRows = buckets.finished.slice(0, 12);
    upcomingRows = buckets.upcoming.slice(0, 10);
  } else if (liveSnapshot?.live?.length || liveSnapshot?.upcoming?.length) {
    origin = 'convex';
    liveRows = liveSnapshot.live ?? [];
    liveTotal = liveRows.length;
    recentRows = liveSnapshot.recent ?? [];
    upcomingRows = liveSnapshot.upcoming ?? [];
  } else {
    origin = 'engine';
    const buckets = partitionFixtures(fixtures);
    // Live desk stays inside the invocation CPU budget: price at most the
    // 40 nearest kick-offs in play, newest results and next kick-offs.
    liveRows = buckets.live.slice(0, 40);
    recentRows = buckets.finished.slice(0, 12);
    upcomingRows = buckets.upcoming.slice(0, 10);
  }

  const rows = (items: any[]) => items.map((row: any) => ({ fixture: row.fixture ?? row }));

  // Frozen pre-match calls: the CI bundle answers with one chunk read instead
  // of pricing every packed fixture inside the invocation. Cover ALL three
  // buckets (live + recent + upcoming) — requesting only the live ids left
  // ~22 recent/upcoming summaries to compute in-request, enough on a cold
  // isolate to breach the CPU allowance (intermittent 1102/503 on client
  // navigation to this desk).
  const precomputed = await readBoardPredictions(
    [...liveRows, ...recentRows, ...upcomingRows].map((row: any) => (row.fixture ?? row).id)
  );

  const pack = (row: { fixture: any }) => {
    const f = row.fixture;
    const p = precomputed.get(f.id) ?? getPredictionSummary(f);
    return {
      fixture: f,
      prediction: p,
      league: fixtureLeague(f),
      home: resolveTeam(f.homeId, f.leagueId),
      away: resolveTeam(f.awayId, f.leagueId),
      history: Array.from({ length: 18 }, (_, i) => {
        const base = p.probabilities.home * 100;
        return Math.max(4, Math.min(94, base + Math.sin(i / 2.4 + f.id.length) * 4 + (i * 0.22)));
      })
    };
  };

  const packedLive = rows(liveRows).map(pack);

  return {
    live: packedLive,
    recent: rows(recentRows).map(pack),
    upcoming: rows(upcomingRows).map(pack),
    sports: SPORTS,
    origin,
    meta: {
      updatedAt: meta?.generatedAt ?? null,
      ageMs: meta?.ageMs ?? null,
      stale: meta?.stale ?? true,
      providerFixtures: meta?.fixtureCount ?? 0,
      leagues: meta?.leagues ?? 0
    },
    finishedWindowHours: FINISHED_TTL_MS / 3_600_000,
    counts: {
      // The desk renders at most forty in-play cards to stay inside the CPU
      // budget, but the count is the whole live set — reporting the slice made
      // this card disagree with the header.
      live: liveTotal,
      // Only football has goals. Summing every score turned basketball points
      // into a four-figure "goals in play" total.
      goals: packedLive.reduce(
        (a, m: any) =>
          a + (m.fixture.sport === 'football' ? (m.fixture.score?.home ?? 0) + (m.fixture.score?.away ?? 0) : 0),
        0
      ),
      value: packedLive.flatMap((m: any) => m.prediction.valueBets).length,
      leagues: new Set(packedLive.map((m: any) => m.fixture.leagueId)).size
    }
  };
};
