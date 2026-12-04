export const prerender = true;
import { SPORT_DASHBOARDS, deskFixtureSlate } from '#lib/data/sportDashboards';
import { mergedFixtures } from '#lib/server/feed';
import { getFixtures } from '#lib/engine/fixtures';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async () => {
  const feed = await mergedFixtures();
  const engine = getFixtures();

  const desks = SPORT_DASHBOARDS.map((def) => {
    // Real provider slate per desk; the engine catalogue only ever fills in
    // when the feed has nothing for the sport (never placeholders over real).
    const provider = deskFixtureSlate(def, feed.fixtures);
    const local = engine.filter((f) => def.leagueIds.includes(f.leagueId));
    const universe = provider.length ? provider : local;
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
