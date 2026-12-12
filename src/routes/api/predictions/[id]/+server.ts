import { error, json } from '@sveltejs/kit';
import { awayTeam, fixtureLeague, homeTeam } from '#lib/data/registry';
import { getFixture } from '#lib/engine/fixtures';
import { getPrediction } from '#lib/engine/predictions';
import { readBoardFixture } from '#lib/server/board';
import { pageFixtureUniverse } from '#lib/server/feed';
import type { RequestHandler } from './$types';

export const prerender = false;

/**
 * Full prediction for one fixture, bundle-first: provider fixtures (af_*)
 * are priced from the frozen board bundle so this endpoint answers for
 * every fixture the boards show, not only the local engine catalogue.
 * Falls back to the engine catalogue; never surfaces an HTML error page.
 */
export const GET: RequestHandler = async ({ params }) => {
  const headers = { 'cache-control': 'public, max-age=30, s-maxage=120' };
  try {
    const bundled = await readBoardFixture(params.id).catch(() => null);
    if (bundled) {
      const fixture = bundled.row.fixture;
      return json(
        {
          fixture,
          league: fixtureLeague(fixture),
          home: homeTeam(fixture),
          away: awayTeam(fixture),
          prediction: getPrediction(fixture)
        },
        { headers }
      );
    }
    const fixture = getFixture(params.id) ?? (await pageFixtureUniverse().catch(() => null))?.fixtures.find((f) => f.id === params.id) ?? null;
    if (!fixture || fixture.source === 'engine') throw error(404, `Fixture ${params.id} not found`);
    return json(
      {
        fixture,
        league: fixtureLeague(fixture),
        home: homeTeam(fixture),
        away: awayTeam(fixture),
        prediction: getPrediction(fixture)
      },
      { headers }
    );
  } catch (e) {
    if (e && typeof e === 'object' && 'status' in e) throw e;
    return json({ error: 'Prediction temporarily unavailable for this fixture' }, { status: 503, headers });
  }
};
