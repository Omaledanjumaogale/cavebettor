import { getAnalytics, getBankroll, getDailyBrief, getDashboard, getMetrics, getOddsMovers } from '#lib/engine/analytics';
import { getPredictionSummary, summarisePrediction, type PredictionSummary } from '#lib/engine/predictions';
import { LEAGUES, MODELS, DATA_SOURCES, TEAM_MAP, LEAGUE_MAP } from '#lib/data/catalog';
import { awayTeam, fixtureLeague, homeTeam } from '#lib/data/registry';
import { feedMeta, mergedFixtures, sportCounts } from '#lib/server/feed';
import { boardBundleReady, readBoardSlice } from '#lib/server/board';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async () => {
  // ── Fast path: the CI prediction bundle answers the board sections ───────
  // One or two chunk reads replace the dashboard's on-demand scan (dozens of
  // per-fixture pricing passes that pushed cold isolates over the CPU limit
  // and produced the intermittent 503s).
  const manifest = await boardBundleReady();
  const bundleRows = manifest ? await readBoardSlice(1, 200) : null;
  const dashboard = bundleRows
    ? {
        metrics: getMetrics(),
        curve: getBankroll(),
        live: [] as never[],
        upcoming: [] as never[],
        finished: [] as never[],
        valueBets: [] as never[],
        predictions: bundleRows.rows.map((row) => ({ fixture: row.fixture, prediction: row.prediction })),
        // The board bundle is a slice of the wire, so its counts come from the
        // slice. The loader overwrites league/source totals from the full wire
        // and feed metadata below.
        counts: {
          fixtures: bundleRows.rows.length,
          live: bundleRows.rows.filter((r) => r.fixture.status === 'live' || r.fixture.status === 'halftime').length,
          upcoming: bundleRows.rows.filter((r) => r.fixture.status === 'scheduled').length,
          finished: bundleRows.rows.filter((r) => r.fixture.status === 'finished').length,
          leagues: new Set(bundleRows.rows.map((r) => r.fixture.leagueId)).size,
          markets: bundleRows.rows.reduce((a, r) => a + r.prediction.valueBets.length, 0),
          sports: new Set(bundleRows.rows.map((r) => r.fixture.sport)).size,
          bookmakers: 0,
          sources: DATA_SOURCES.filter((s) => s.status === 'healthy').length,
          avgConfidence: Math.round(bundleRows.rows.reduce((a, r) => a + r.prediction.confidence, 0) / Math.max(1, bundleRows.rows.length)),
          valueBets: bundleRows.rows.reduce((a, r) => a + r.prediction.valueBets.length, 0)
        }
      }
    : getDashboard();
  const analytics = getAnalytics();
  const [wireSet, wireMeta] = await Promise.all([mergedFixtures(), feedMeta()]);

  // The wire is the real collected provider snapshot; every number below is
  // derived from it, so the dashboard cannot drift back to mock data.
  // Count the whole live set, then show only the first few. Slicing first and
  // reporting the slice length made the dashboard claim "8 in play" while the
  // header chip showed the real 50-odd.
  const liveAll = wireSet.fixtures.filter((f) => f.status === 'live' || f.status === 'halftime');
  const wireLive = liveAll
    .slice(0, 8)
    .map((f) => ({
      id: f.id,
      sport: f.sport,
      home: homeTeam(f)?.name ?? f.homeId,
      away: awayTeam(f)?.name ?? f.awayId,
      homeScore: f.score.home,
      awayScore: f.score.away,
      minute: f.minute ?? null,
      period: f.period ?? '',
      league: fixtureLeague(f)?.name ?? f.leagueId,
      kickoff: f.kickoff
    }));
  const wire = {
    source: wireSet.source,
    providerFixtures: wireSet.providerCount,
    total: wireSet.fixtures.length,
    liveNow: liveAll.length,
    updatedAt: wireMeta?.generatedAt ?? null,
    ageMs: wireMeta?.ageMs ?? null,
    stale: wireMeta?.stale ?? true,
    sports: sportCounts(wireSet.fixtures),
    live: wireLive
  };

  // Counts describe the whole collected universe, not the 200-row board slice.
  const counts = {
    ...dashboard.counts,
    fixtures: wire.total,
    live: wireSet.fixtures.filter((f) => f.status === 'live' || f.status === 'halftime').length,
    upcoming: wireSet.fixtures.filter((f) => f.status === 'scheduled').length,
    finished: wireSet.fixtures.filter((f) => f.status === 'finished').length,
    leagues: new Set(wireSet.fixtures.map((f) => f.leagueId)).size,
    sports: Object.keys(wire.sports).length
  };
  const { metrics } = dashboard;
  const curve = dashboard.curve.filter((row: any, i: number) => i % 2 === 0);

  // Bundle rows already carry summaries; on the compute path they carry full
  // predictions that need trimming.
  const predictFor = (id: string) => {
    const hit = dashboard.predictions.find((p: any) => p.fixture.id === id);
    if (!hit) return null;
    return bundleRows ? (hit.prediction as PredictionSummary) : summarisePrediction(hit.prediction as Parameters<typeof summarisePrediction>[0]);
  };

  const live = dashboard.live.slice(0, 6).map((f) => ({
    fixture: f,
    prediction: predictFor(f.id) ?? getPredictionSummary(f)
  }));
  // Bundle path: the precomputed rows ARE the upcoming board (kickoff order).
  const upcoming = bundleRows
    ? bundleRows.rows.filter((row) => row.fixture.status === 'scheduled').slice(0, 8)
    : dashboard.upcoming.slice(0, 8).map((f) => ({
        fixture: f,
        prediction: predictFor(f.id) ?? getPredictionSummary(f)
      }));

  // Value bets straight off the precomputed rows, ranked by edge.
  const valueBets = bundleRows
    ? bundleRows.rows
        .flatMap((row) =>
          row.prediction.valueBets.map((bet) => ({
            ...bet,
            fixture: row.fixture,
            fixtureLabel: `${row.fixture.homeTeam?.name ?? row.fixture.homeId} vs ${row.fixture.awayTeam?.name ?? row.fixture.awayId}`,
            leagueLabel: row.fixture.league?.name ?? row.fixture.leagueId,
            sport: row.fixture.sport
          }))
        )
        .sort((a, b) => b.edge - a.edge)
        .slice(0, 8)
    : dashboard.valueBets.map((v) => ({
    ...v,
    fixture: v.fixture,
    fixtureLabel: `${TEAM_MAP[v.fixture.homeId]?.name} vs ${TEAM_MAP[v.fixture.awayId]?.name}`,
    leagueLabel: LEAGUE_MAP[v.fixture.leagueId]?.name,
    sport: v.fixture.sport
  }));

  return {
    counts,
    metrics,
    curve,
    wire,
    live,
    upcoming,
    valueBets: valueBets.map((v: any) => ({
      ...v,
      fixture: null,
      fixtureId: v.fixture?.id ?? v.fixtureId,
      fixtureLabel: v.fixtureLabel ?? `${TEAM_MAP[v.fixture?.homeId]?.name} vs ${TEAM_MAP[v.fixture?.awayId]?.name}`,
      leagueLabel: v.leagueLabel ?? LEAGUE_MAP[v.fixture?.leagueId]?.name,
      sport: v.sport ?? v.fixture?.sport
    })),
    brief: (() => {
      const brief = getDailyBrief();
      return {
        generatedAt: brief.generatedAt,
        headline: brief.headline,
        body: brief.body,
        analysis: `Best-price shopping is doing the work today: ${brief.value.length} headline signals sit above fair on average. Model disagreement is widest in the live markets, where line movement has been sharper than the pre-match close. Treat the paper desk as the risk reference before committing size.`,
        watchlist: brief.watchlist
      };
    })(),
    movers: getOddsMovers().map((m) => ({
      fixtureId: m.fixture.id,
      leagueId: m.fixture.leagueId,
      homeId: m.fixture.homeId,
      awayId: m.fixture.awayId,
      selection: m.selection,
      odds: m.odds,
      drift: m.drift
    })),
    roiBySport: analytics.roiBySport,
    roiByMarket: analytics.roiByMarket,
    monthly: analytics.monthly,
    // Competitions the wire actually returned, ordered by how many fixtures
    // they carry — never a fixed catalogue list.
    leagues: [...new Map(wireSet.fixtures.map((f) => [f.leagueId, f])).values()]
      .map((f) => {
        const league = fixtureLeague(f);
        return {
          id: f.leagueId,
          name: league?.name ?? f.leagueId,
          country: league?.country ?? '',
          sport: f.sport,
          fixtures: wireSet.fixtures.filter((row) => row.leagueId === f.leagueId).length
        };
      })
      .sort((a, b) => b.fixtures - a.fixtures)
      .slice(0, 8),
    models: MODELS.slice(0, 4).map((m) => ({
      id: m.id,
      name: m.name,
      status: m.status,
      accuracy: m.accuracy,
      roi: m.roi,
      version: m.version,
      drift: m.drift
    })),
    sources: {
      total: DATA_SOURCES.length,
      healthy: DATA_SOURCES.filter((s) => s.status === 'healthy').length,
      degraded: DATA_SOURCES.filter((s) => s.status === 'degraded').length,
      needsKey: DATA_SOURCES.filter((s) => s.status === 'needs-key').length,
      records: DATA_SOURCES.reduce((a, s) => a + s.recordsToday, 0)
    },
    accuracySeries: analytics.accuracy.slice(-30)
  };
};
