export const prerender = true;
import { SPORT_DASHBOARDS, deskFixtureSlate } from '#lib/data/sportDashboards';
import { mergedFixtures } from '#lib/server/feed';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async () => {
  const feed = await mergedFixtures();

  const desks = SPORT_DASHBOARDS.map((def) => {
    // Real provider slate per desk ONLY. Simulated engine fixtures never
    // fill a desk: a sport with no collected fixtures shows zero, honestly.
    const universe = deskFixtureSlate(def, feed.fixtures);
    const provider = universe;
    const live = universe.filter((f) => f.status === 'live' || f.status === 'halftime').length;
    return {
      id: def.id,
      name: def.name,
      icon: def.icon,
      accent: def.accent,
      tagline: def.tagline,
      engine: def.engine,
      providerHost: def.providerHost,
      leagues: [...new Map(
        universe.map((f) => [f.leagueId, { id: f.leagueId, fixtures: 0 }])
      ).values()]
        .map((l) => ({ ...l, fixtures: universe.filter((f) => f.leagueId === l.id).length }))
        .filter((l) => l.fixtures > 0)
        .sort((a, b) => b.fixtures - a.fixtures)
        .slice(0, 8),
      fixtures: universe.length,
      live,
      totalLive: feed.providerCount,
      providerBacked: provider.length > 0
    };
  });

  return { desks };
};
