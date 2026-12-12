import { building } from '$app/env';
import { BOOKMAKERS, LEAGUE_MAP, TEAM_MAP } from '#lib/data/catalog';
import { awayTeam, fixtureLeague, homeTeam, resolveTeam } from '#lib/data/registry';
import { getPrediction } from '#lib/engine/predictions';
import { boardValueIds, readBoardPredictions } from '#lib/server/board';
import { arbitrage, bookPrices } from '#lib/engine/books';
import { pageFixtureUniverse } from '#lib/server/feed';
import { applyMarketPrices, readMarketPrices } from '#lib/server/providers/marketFeed';
import type { PageServerLoad } from './$types';
import { sortBySchedule } from '#lib/schedule';

export const load: PageServerLoad = async ({ url }) => {
  // Prerendering has no query string; default to the first upcoming fixture.
  const params = building ? new URLSearchParams() : url.searchParams;
  const [universe, marketBundle] = await Promise.all([pageFixtureUniverse(), readMarketPrices()]);
  // The odds desk covers the whole schedulable slate, not an arbitrary 40.
  const upcoming = sortBySchedule(universe.fixtures.filter((f) => f.status !== 'finished'));
  const selectedId = params.get('id') ?? upcoming[0]?.id;
  const fixture = upcoming.find((f) => f.id === selectedId) ?? upcoming[0];
  const prediction = getPrediction(fixture);
  const league = fixtureLeague(fixture);

  // Overlay the real market prices when the collector has any for this match.
  const marketPrices = marketBundle?.prices ?? [];
  if (marketPrices.length) {
    applyMarketPrices(prediction.markets, marketPrices, fixture.id);
  }

  const matrices = prediction.markets.map((market) => ({
    id: market.id,
    label: market.label,
    group: market.group,
    outcomes: market.outcomes.map((outcome) => {
      const prices = bookPrices(outcome.modelProbability, `${fixture.id}-${market.id}-${outcome.id}`);
      const best = prices.reduce((a, b) => (b.odds > a.odds ? b : a));
      return {
        id: outcome.id,
        label: outcome.label,
        modelProbability: outcome.modelProbability,
        fairOdds: outcome.fairOdds,
        bestBook: best.name,
        bestOdds: best.odds,
        edge: outcome.edge,
        prices: prices.map((p) => ({ id: p.id, odds: p.odds, colour: p.colour, shortName: p.shortName }))
      };
    })
  }));

  // Arbitrage scan AND movers are bundle-only: the previous desk priced the
  // selected fixture plus up to 24 arb candidates plus 24 movers with the
  // full engine in one invocation (~49 full predictions), which breaches
  // the Workers CPU allowance on every cold isolate (deterministic 1102 on
  // __data.json client navigations). The CI bundle already carries a frozen
  // summary per fixture, so both scans read those and never compute: a
  // fixture the bundle has not covered yet simply does not appear until the
  // next bundle build. The only in-request full prediction left is the
  // selected fixture's market ladders below.
  // One bundle read serves both scans: arbitrage over the nearest 48
  // kick-offs; movers over the manifest's value fixtures (value edges are
  // sparse across the slate — scanning only the nearest kick-offs left the
  // movers table empty even at 144).
  const scan = upcoming.slice(0, 48);
  const valueIds = await boardValueIds().catch(() => null);
  const moverFixtures = valueIds ? upcoming.filter((f) => valueIds.has(f.id)) : [];
  const arbPre = await readBoardPredictions([...scan, ...moverFixtures].map((f) => f.id));
  const arbs = scan
    .map((f) => {
      const home = resolveTeam(f.homeId, f.leagueId);
      const away = resolveTeam(f.awayId, f.leagueId);
      const p = arbPre.get(f.id);
      if (!p) return null;
      const probabilities =
        p.probabilities.draw > 0.005
          ? [p.probabilities.home, p.probabilities.draw, p.probabilities.away]
          : [p.probabilities.home, p.probabilities.away];
      if (probabilities.length < 2) return null;
      const labels = probabilities.length === 3 ? [`${home.name} win`, 'Draw', `${away.name} win`] : [home.name, away.name];
      const result = arbitrage(probabilities, `${f.id}-arb`);
      return {
        fixtureId: f.id,
        kickoff: f.kickoff,
        sport: f.sport,
        league: fixtureLeague(f).name,
        home: home.name,
        away: away.name,
        market: probabilities.length === 3 ? 'Match result — 1X2' : 'Moneyline',
        margin: result.margin,
        totalImplied: result.totalImplied,
        outcomes: result.outcomes.map((o, i) => ({ label: labels[i], odds: o.odds, book: o.name, implied: o.implied }))
      };
    })
    .filter((x): x is NonNullable<typeof x> => x !== null)
    .sort((a, b) => (b?.margin ?? -1) - (a?.margin ?? -1))
    .slice(0, 8);

  return {
    fixtures: upcoming.slice(0, 60).map((f) => ({
      id: f.id,
      label: `${resolveTeam(f.homeId, f.leagueId).name} vs ${resolveTeam(f.awayId, f.leagueId).name}`,
      league: fixtureLeague(f).name,
      kickoff: f.kickoff
    })),
    selected: {
      fixture,
      league,
      home: homeTeam(fixture),
      away: awayTeam(fixture),
      probabilities: prediction.probabilities,
      confidence: prediction.confidence,
      generatedAt: prediction.generatedAt,
      markets: matrices
    },
    bookmakers: BOOKMAKERS,
    marketFeed: {
      provider: marketBundle?.provider ?? 'none',
      prices: marketPrices.length,
      collectedAt: marketBundle?.collectedAt ?? null,
      sports: marketBundle?.sports ?? []
    },
    arbs,
    // Movers from the same frozen summaries: each covered fixture's
    // strongest value bet is its biggest model-vs-market gap — the price
    // the model believes has moved in the punter's favour.
    movers: moverFixtures
      .flatMap((f) => {
        const p = arbPre.get(f.id);
        const bet = p?.valueBets.reduce((best, b) => (b.edge > (best?.edge ?? -Infinity) ? b : best), undefined as undefined | (typeof p.valueBets)[number]);
        if (!bet || bet.edge <= 0) return [];
        return [{
          fixtureId: f.id,
          sport: f.sport,
          league: fixtureLeague(f).name,
          home: resolveTeam(f.homeId, f.leagueId).name,
          away: resolveTeam(f.awayId, f.leagueId).name,
          selection: bet.selection,
          odds: bet.odds,
          drift: bet.edge,
          edge: bet.edge,
          kickoff: f.kickoff
        }];
      })
      .sort((a, b) => b.edge - a.edge)
      .slice(0, 8)
  };
};
