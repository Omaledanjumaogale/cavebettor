import { pageFixtureUniverse } from '#lib/server/feed';
import { getPrediction } from '#lib/engine/predictions';
import { fixtureLeague, homeTeam, awayTeam } from '#lib/data/registry';
import { SPORT_MAP } from '#lib/data/catalog';
import { boardBundleReady, readBoardSlice } from '#lib/server/board';
import type { PageServerLoad } from './$types';

/**
 * Supplies the betslip builder with priced, selectable markets.
 *
 * The builder reads ONLY the CI prediction bundle (one or two chunk reads):
 * parsing the whole feed and pricing 40 fixtures with their full market
 * ladders in-request is what pushed this page over the Workers CPU budget
 * and produced the 503s on navigation. Every fixture contributes its frozen
 * headline call plus every value selection the model publishes, so the slip
 * still offers real collected fixtures only.
 */
export const load: PageServerLoad = async () => {
  const manifest = await boardBundleReady();
  const slice = manifest ? await readBoardSlice(1, 200) : null;

  const selections: any[] = [];
  let source: 'provider' | 'engine' | 'convex' = 'provider';

  if (slice) {
    for (const { fixture, prediction } of slice.rows) {
      if (fixture.status === 'finished') continue;
      const home = fixture.homeTeam?.name ?? fixture.homeId;
      const away = fixture.awayTeam?.name ?? fixture.awayId;
      const league = fixture.league?.name ?? fixture.leagueId;
      const sportLabel = SPORT_MAP[fixture.sport]?.name ?? fixture.sport;
      const common = {
        fixtureId: fixture.id,
        fixtureLabel: `${home} v ${away}`,
        league,
        leagueId: fixture.leagueId,
        sport: fixture.sport,
        sportLabel,
        kickoff: fixture.kickoff,
        status: fixture.status
      };
      // The frozen headline call leads every fixture.
      const headline = prediction.recommended ?? prediction.recommendations[0];
      if (headline) {
        selections.push({
          id: `${fixture.id}:headline`,
          marketId: headline.marketId ?? headline.market ?? 'result',
          marketLabel: headline.market ?? 'Match result',
          marketGroup: (headline as { marketGroup?: string }).marketGroup ?? 'match',
          outcomeId: headline.selection ?? 'call',
          label: headline.selection ?? 'Model call',
          odds: headline.odds,
          bestBook: (headline as { bookmaker?: string }).bookmaker ?? 'Model price',
          probability: headline.modelProbability,
          edge: headline.edge,
          kelly: (headline as { kellyStake?: number }).kellyStake ?? 0,
          confidence: headline.confidence,
          ...common
        });
      }
      // Then every selection the model actually publishes as value.
      for (const bet of prediction.valueBets) {
        selections.push({
          id: `${fixture.id}:${bet.marketId ?? bet.market}:${bet.selection}`,
          marketId: bet.marketId ?? bet.market ?? 'result',
          marketLabel: bet.market ?? 'Value selection',
          marketGroup: bet.marketGroup ?? 'match',
          outcomeId: bet.selection ?? 'value',
          label: bet.selection ?? 'Value',
          odds: bet.odds,
          bestBook: bet.bookmaker ?? 'Model price',
          probability: bet.modelProbability,
          edge: bet.edge,
          kelly: bet.kellyStake ?? 0,
          confidence: bet.confidence,
          ...common
        });
      }
    }
  }

  // Bundle absent or empty: the bounded compute fallback prices only the
  // nearest 12 fixtures and never parses the whole feed.
  if (!selections.length) {
    const universe = await pageFixtureUniverse();
    source = universe.source;
    const fixtures = universe.fixtures
      .filter((fixture) => fixture.status !== 'finished')
      .sort((a, b) => new Date(a.kickoff).getTime() - new Date(b.kickoff).getTime())
      .slice(0, 12);
    for (const fixture of fixtures) {
      let prediction;
      try {
        prediction = getPrediction(fixture);
      } catch {
        continue;
      }
      const home = homeTeam(fixture);
      const away = awayTeam(fixture);
      const league = fixtureLeague(fixture);
      for (const market of prediction.markets) {
        for (const outcome of market.outcomes) {
          if (outcome.bookOdds <= 1.01) continue;
          selections.push({
            id: `${fixture.id}:${market.id}:${outcome.id}`,
            fixtureId: fixture.id,
            fixtureLabel: `${home.name} v ${away.name}`,
            league: league.name,
            leagueId: fixture.leagueId,
            sport: fixture.sport,
            sportLabel: SPORT_MAP[fixture.sport]?.name ?? fixture.sport,
            kickoff: fixture.kickoff,
            status: fixture.status,
            marketId: market.id,
            marketLabel: market.label,
            marketGroup: market.group,
            outcomeId: outcome.id,
            label: outcome.label,
            odds: outcome.bookOdds,
            bestBook: outcome.bestBook,
            probability: outcome.modelProbability,
            edge: outcome.edge,
            kelly: outcome.kelly,
            confidence: outcome.confidence
          });
        }
      }
    }
  }

  return {
    // Ranked by model probability: the strongest options lead the builder.
    selections: selections.sort((a, b) => b.probability - a.probability).slice(0, 400),
    fixtures: selections.length ? new Set(selections.map((s) => s.fixtureId)).size : 0,
    bankrollNgn: 1_250_000,
    source
  };
};
