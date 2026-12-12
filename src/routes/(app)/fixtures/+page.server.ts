import { building } from '$app/env';
import { LEAGUES, SPORTS, TEAM_MAP } from '#lib/data/catalog';
import { fixtureLeague, homeTeam, awayTeam } from '#lib/data/registry';
import { getPredictionSummary, type PredictionSummary } from '#lib/engine/predictions';
import { feedMeta, pageFixtureUniverse, sportCounts } from '#lib/server/feed';
import { FINISHED_TTL_MS, lifecycleOf } from '#lib/server/lifecycle';
import { boardBundleReady, boardDays, boardValueIds, readBoardPredictions, readBoardSlice } from '#lib/server/board';
import { compareSchedule, nextUp, sortBySchedule } from '#lib/schedule';
import { dateKey, todayKey } from '#lib/format';
import type { PageServerLoad } from './$types';

// NOTE: this page is deliberately NOT prerendered. A prerendered board
// ignores the query string at runtime (it served the unfiltered default
// slates for ?sport= links), and filtered boards are a first-class entry
// point (sport desks, shared links). The live load below is bundle-backed
// and edge-cached instead — pricing in-request is what used to breach the
// Workers CPU allowance into Cloudflare 1102 / "503 tunnel" errors.
const PAGE_SIZE = 24;

export const load: PageServerLoad = async ({ url }) => {
  // (The `building` branch only matters if load ever runs during a build;
  // there is never a query string then.)
  const params = building ? new URLSearchParams() : url.searchParams;
  const sport = params.get('sport') ?? 'all';
  const league = params.get('league') ?? 'all';
  // Defaults on every fresh page load: all sports, upcoming fixtures, today's
  // schedule. The board a subscriber lands on is "what is next today", not a
  // mixed bag of every status. "Upcoming & live" stays one chip away.
  const status = ['upcoming-live', 'live', 'upcoming', 'value', 'finished'].includes(params.get('status') ?? '')
    ? (params.get('status') as string)
    : 'upcoming';
  const q = (params.get('q') ?? '').toLowerCase();
  const view = params.get('view') === 'table' ? 'table' : 'grid';
  // Kick-off window: "next hour" through "next 24 hours".
  const within = params.get('within') ?? 'all';
  const page = Math.max(1, Number(params.get('page') ?? '1') || 1);

  const dayKey = (iso: string) => dateKey(iso);
  const today = todayKey();
  // Day filter: absent or "today" means today's date at request time; "every"
  // lifts the day filter entirely. Anything else is an explicit ISO date.
  const rawDay = params.get('day') ?? '';
  const day = rawDay === 'every' ? 'all' : rawDay && /^\d{4}-\d{2}-\d{2}$/.test(rawDay) ? rawDay : today;

  const meta = await feedMeta();

  // ── Fast path: the default board is served from the CI prediction bundle ─
  // One precomputed chunk replaces the full-feed parse plus dozens of
  // per-fixture pricing passes that breached the Workers CPU allowance.
  const atDefaults = !building && sport === 'all' && league === 'all' && status === 'upcoming' && day === today && !q && within === 'all' && view === 'grid';
  if (atDefaults) {
    const manifest = await boardBundleReady();
    const slice = manifest ? await readBoardSlice(page, PAGE_SIZE) : null;
    if (slice && meta?.fixtureCount) {
      const rows = slice.rows;
      const upcomingNext = nextUp(rows, Date.now());
      const nextUpId = upcomingNext?.fixture.id ?? null;
      return {
        filters: { sport, league, status, q, view, day, within },
        ordering: {
          by: 'kickoff:asc',
          generatedAt: new Date().toISOString(),
          nextUpId
        },
        total: meta.fixtureCount,
        filteredTotal: slice.total,
        stats: { live: meta.liveCount ?? 0, upcoming: meta.upcomingCount ?? slice.total, finished: Math.max(0, meta.fixtureCount - (meta.liveCount ?? 0) - slice.total), leagues: meta.leagues ?? 0, provider: true },
        finishedWindowHours: FINISHED_TTL_MS / 3_600_000,
        sportCounts: {},
        page,
        pageCount: Math.max(1, Math.ceil(slice.total / PAGE_SIZE)),
        fixtures: rows,
        leagues: [],
        days: boardDays(),
        today,
        sports: SPORTS,
        feed: {
          source: 'provider' as const,
          generatedAt: meta.generatedAt ?? null,
          ageMs: meta.ageMs ?? null,
          stale: meta.stale ?? false,
          leagues: meta.leagues ?? 0,
          liveCount: meta.liveCount ?? 0
        }
      };
    }
  }

  const [universe, freshMeta] = await Promise.all([pageFixtureUniverse(), feedMeta()]);
  const all = universe.fixtures;
  const days = [...new Set(all.map((f) => dayKey(f.kickoff)))].sort();

  const WINDOWS: Record<string, number> = { '1h': 1, '3h': 3, '6h': 6, '12h': 12, '24h': 24 };
  const windowHours = WINDOWS[within] ?? 0;
  const now = Date.now();

  // A result is only listed while it is inside the retention window; after
  // that it has been archived for retraining and leaves the interface.
  const inResultsWindow = (f: (typeof all)[number]) => {
    const life = lifecycleOf(f);
    return life.state === 'finished' && !life.expired;
  };

  const filtered = all.filter((f) => {
    if (sport !== 'all' && f.sport !== sport) return false;
    if (league !== 'all' && f.leagueId !== league) return false;
    if (day !== 'all' && dayKey(f.kickoff) !== day) return false;
    // "Upcoming & live" means everything still to play or in play — results
    // live in the Finished tab, never in the upcoming list.
    if (status === 'upcoming-live' && f.status === 'finished') return false;
    if (status === 'live' && f.status !== 'live' && f.status !== 'halftime') return false;
    if (status === 'upcoming' && f.status !== 'scheduled') return false;
    if (status === 'finished' && !inResultsWindow(f)) return false;
    if (windowHours) {
      const kickoff = +new Date(f.kickoff);
      if (f.status === 'finished') return false;
      if (f.status === 'scheduled' && (kickoff < now || kickoff > now + windowHours * 3_600_000)) return false;
    }
    if (q) {
      const hay = `${homeTeam(f).name} ${awayTeam(f).name} ${fixtureLeague(f).name}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  // The value filter applies before pagination, otherwise a page can be
  // half empty while later pages still contain qualifying fixtures. The
  // bundle's frozen value index answers this without pricing every fixture
  // in-request (pricing the whole filtered set was a guaranteed CPU breach);
  // the compute scan remains only as the no-bundle fallback.
  let eligible = filtered;
  if (status === 'value') {
    const valueIds = await boardValueIds();
    eligible = valueIds ? filtered.filter((f) => valueIds.has(f.id)) : filtered.filter((f) => getPredictionSummary(f).valueBets.length > 0);
  }

  // Rank by the schedule before slicing: the page must show the next matches,
  // not the most likely ones. Probability ranks the value board instead.
  const scheduled = status === 'finished' ? [...eligible].sort((a, b) => compareSchedule(b, a)) : sortBySchedule(eligible);

  // Predictions for the rendered slice come from the CI bundle first;
  // only fixtures the bundle has not reached yet are priced in-request.
  const pageCount = Math.max(1, Math.ceil(scheduled.length / PAGE_SIZE));
  const safePage = Math.min(page, pageCount);
  const window = scheduled.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE);
  const bundledPredictions = await readBoardPredictions(window.map((f) => f.id));
  const rows = window.map((fixture) => ({
    fixture,
    prediction: bundledPredictions.get(fixture.id) ?? getPredictionSummary(fixture)
  }));

  // The single earliest kick-off that has not started yet, marked on the page.
  const upcomingNext = nextUp(rows, Date.now());
  const nextUpId = upcomingNext?.fixture.id ?? null;

  // Every competition that actually has fixtures — provider leagues included.
  const leagueCounts = new Map<string, { id: string; name: string; shortName: string; sport: string; country: string; colour: string; count: number }>();
  for (const fixture of all) {
    const record = fixtureLeague(fixture);
    const existing = leagueCounts.get(record.id);
    if (existing) existing.count += 1;
    else
      leagueCounts.set(record.id, {
        id: record.id,
        name: record.name,
        shortName: record.shortName,
        sport: record.sport,
        country: record.country,
        colour: record.colour,
        count: 1
      });
  }
  // Catalogue leagues with no fixtures today are still listed so the filter
  // does not silently change shape between refreshes.
  for (const catalogue of LEAGUES) {
    if (!leagueCounts.has(catalogue.id)) {
      leagueCounts.set(catalogue.id, {
        id: catalogue.id,
        name: catalogue.name,
        shortName: catalogue.shortName,
        sport: catalogue.sport,
        country: catalogue.country,
        colour: catalogue.colour,
        count: 0
      });
    }
  }
  const leagues = [...leagueCounts.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));

  const counts = sportCounts(all);
  const upcoming = all.filter((f) => f.status === 'scheduled').length;
  const live = all.filter((f) => f.status === 'live' || f.status === 'halftime').length;
  const finished = all.filter(inResultsWindow).length;

  return {
    filters: { sport, league, status, q, view, day, within },
    ordering: {
      by: status === 'finished' ? 'finishedAt:desc' : 'kickoff:asc', // earliest kick-off first, last game of the day last
      generatedAt: new Date().toISOString(),
      nextUpId
    },
    total: all.length,
    filteredTotal: filtered.length,
    stats: { live, upcoming, finished, leagues: leagueCounts.size, provider: universe.source === 'provider' },
    finishedWindowHours: FINISHED_TTL_MS / 3_600_000,
    sportCounts: counts,
    page: safePage,
    pageCount,
    fixtures: rows,
    leagues: leagues.slice(0, 400),
    days,
    today,
    sports: SPORTS,
    feed: {
      source: universe.source,
      generatedAt: meta?.generatedAt ?? null,
      ageMs: meta?.ageMs ?? null,
      stale: freshMeta?.stale ?? false,
      leagues: freshMeta?.leagues ?? leagueCounts.size,
      liveCount: freshMeta?.liveCount ?? live
    }
  };
};
