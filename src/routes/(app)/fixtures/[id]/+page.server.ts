import { error } from '@sveltejs/kit';
import { LEAGUE_MAP, MODELS, TEAM_MAP, BOOKMAKERS } from '#lib/data/catalog';
import { awayTeam, fixtureLeague, homeTeam, resolveTeam } from '#lib/data/registry';
import { getFixture } from '#lib/engine/fixtures';
import { getPrediction, getPredictionSummary } from '#lib/engine/predictions';
import { getLeagueTable } from '#lib/engine/analytics';
import { pageFixtureUniverse } from '#lib/server/feed';
import { readBoardFixture } from '#lib/server/board';
import type { PageServerLoad } from './$types';
import type { Fixture } from '#lib/types';

export const load: PageServerLoad = async ({ params }) => {
  // Fast path: the CI bundle holds this fixture (with exact team/league
  // records) in one chunk. Parsing the whole provider feed plus pricing the
  // fixture and five neighbours in-request is what pushed full-analysis
  // opens over the Workers CPU budget into the 503 error page, so the full
  // feed is only touched when the bundle cannot serve the fixture
  // (finished results, older windows, engine catalogue).
  const bundled = await readBoardFixture(params.id).catch(() => null);

  let fixture: Fixture;
  let league: ReturnType<typeof fixtureLeague>;
  let home: ReturnType<typeof homeTeam>;
  let away: ReturnType<typeof awayTeam>;
  let prediction: ReturnType<typeof getPrediction>;
  let related: { fixture: Fixture; prediction: ReturnType<typeof getPredictionSummary> }[];
  if (bundled) {
    fixture = bundled.row.fixture;
    league = fixtureLeague(fixture);
    home = homeTeam(fixture);
    away = awayTeam(fixture);
    // The detail surface needs the full market ladders, score grid and
    // ensemble decomposition — one full pricing pass for THIS fixture only.
    prediction = getPrediction(fixture);
    related = bundled.related;
  } else {
    const universe = await pageFixtureUniverse();
    const found = universe.fixtures.find((f) => f.id === params.id) ?? getFixture(params.id);
    // Simulated engine fixtures are admin-only test data — never a user page.
    if (!found || found.source === 'engine') {
      // Results leave the board 24 hours after full time; the settled markets
      // stay in the retraining archive, not on a page.
      throw error(404, 'This fixture has left the board. Results are archived 24 hours after full time and used to retrain the models.');
    }
    fixture = found;
    league = fixtureLeague(fixture);
    home = homeTeam(fixture);
    away = awayTeam(fixture);
    prediction = getPrediction(fixture);
    // Neighbours are cards, not analyses: summaries keep this load to one
    // full pricing pass instead of six.
    related = universe.fixtures
      .filter((f) => f.leagueId === fixture.leagueId && f.id !== fixture.id)
      .slice(0, 5)
      .map((f) => ({ fixture: f, prediction: getPredictionSummary(f) }));
  }

  return {
    fixture,
    league,
    home,
    away,
    prediction,
    related,
    table: league.sport === 'football' ? getLeagueTable(league.id).slice(0, 8) : [],
    bookmakers: BOOKMAKERS,
    models: MODELS.filter((m) => m.family !== 'llm').map((m) => ({
      id: m.id,
      name: m.name,
      version: m.version,
      status: m.status,
      accuracy: m.accuracy,
      family: m.family,
      calibration: m.calibration
    }))
  };
};
