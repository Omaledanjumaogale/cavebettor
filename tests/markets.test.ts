import { describe, expect, it } from 'vitest';
import { getFixtures } from '../src/lib/engine/fixtures';
import { getPrediction } from '../src/lib/engine/predictions';
import { fixtureLeague } from '../src/lib/data/registry';
import { scoringProfile } from '../src/lib/engine/scoring';

const lineOf = (label: string): number | null => {
  const m = /\b(over|under|o|u)\s+([0-9]+(?:\.[0-9]+)?)/i.exec(label);
  return m ? Number(m[2]) : null;
};

// Over / under ladders only — exact totals and score bands are not lines.
const totals = (id: string) =>
  !id.includes('exact') &&
  !id.includes('band') &&
  (id.startsWith('total') || id.startsWith('h1total') || id.startsWith('p1total') ||
    id.startsWith('f5total') || id.startsWith('games') || id.endsWith('total'));

describe('totals and handicap markets', () => {
  const fixtures = getFixtures().filter((f) => f.status !== 'finished').slice(0, 64);

  it('never quotes a total inside the coin-flip band', () => {
    for (const fixture of fixtures) {
      const card = getPrediction(fixture);
      for (const market of card.markets.filter((m) => totals(m.id))) {
        for (const outcome of market.outcomes) {
          expect(outcome.modelProbability).toBeLessThanOrEqual(0.93);
          expect(outcome.modelProbability).toBeGreaterThanOrEqual(0.07);
        }
      }
    }
  });

  it('quotes half lines only', () => {
    for (const fixture of fixtures) {
      const card = getPrediction(fixture);
      for (const market of card.markets.filter((m) => totals(m.id))) {
        for (const outcome of market.outcomes) {
          const line = lineOf(outcome.label);
          if (line === null) continue;
          // .5 lines mean the market can never push.
          expect(Math.abs((line % 1) - 0.5)).toBeLessThan(1e-9);
        }
      }
    }
  });

  it('prices every total against a competition prior', () => {
    for (const fixture of fixtures) {
      const card = getPrediction(fixture);
      for (const market of card.markets.filter((m) => totals(m.id))) {
        for (const outcome of market.outcomes) {
          expect(typeof outcome.prior).toBe('number');
          expect(outcome.prior!).toBeGreaterThan(0);
          expect(outcome.prior!).toBeLessThan(1);
        }
      }
    }
  });

  it('keeps projected totals inside the fixture and the competition', () => {
    for (const fixture of fixtures) {
      const card = getPrediction(fixture);
      const league = fixtureLeague(fixture);
      const profile = scoringProfile(fixture.sport, fixture.leagueId, `${league.name} ${league.country}`);
      const { home, away, total } = card.expectedGoals;
      expect(total).toBeCloseTo(home + away, 2);
      expect(total).toBeGreaterThan(0);
      if (fixture.status === 'scheduled') {
        expect(total).toBeLessThan(profile.total * 1.45);
        expect(total).toBeGreaterThan(profile.total * 0.55);
      }
    }
  });

  it('orders the ladder outward from the model mean', () => {
    for (const fixture of fixtures) {
      const card = getPrediction(fixture);
      const mean = card.expectedGoals.total;
      const market = card.markets.find((m) => m.id.startsWith('total'));
      if (!market) continue;
      const quoted = market.outcomes
        .map((o) => ({ line: lineOf(o.label), p: o.modelProbability, label: o.label }))
        .filter((x): x is { line: number; p: number; label: string } => x.line !== null);
      for (const quote of quoted) {
        const distance = Math.abs(quote.line - mean);
        // No quote may sit on top of the model's own expectation.
        expect(distance).toBeGreaterThan(0.2);
      }
    }
  });

  it('never recommends both sides of one total', () => {
    for (const fixture of fixtures) {
      const card = getPrediction(fixture);
      const keys = new Map<string, Set<string>>();
      for (const rec of card.recommendations) {
        const line = lineOf(rec.selection);
        if (line === null) continue;
        const side = /\bover\b/i.test(rec.selection) ? 'over' : 'under';
        const key = `${rec.marketId}|${line}`;
        const set = keys.get(key) ?? new Set<string>();
        set.add(side);
        keys.set(key, set);
      }
      for (const set of keys.values()) {
        expect(set.size).toBe(1);
      }
    }
  });

  it('only recommends totals with a live edge and a fair price', () => {
    for (const fixture of fixtures) {
      const card = getPrediction(fixture);
      for (const rec of card.recommendations) {
        if (lineOf(rec.selection) === null) continue;
        if (!/total/i.test(rec.market)) continue;
        expect(rec.modelProbability).toBeGreaterThanOrEqual(0.58);
        expect(rec.modelProbability).toBeLessThanOrEqual(0.94);
        expect(rec.odds).toBeGreaterThanOrEqual(1.05);
      }
    }
  });

  it('keeps the kickoff card frozen once the clock starts', () => {
    // A live score must never rewrite the published board. The interval
    // markets stay exactly as they were priced before the whistle, and the
    // settlement is graded against those calls.
    for (const fixture of fixtures.filter((f) => f.status !== 'scheduled')) {
      const card = getPrediction(fixture);
      const kickoff = {
        ...fixture,
        status: 'scheduled' as const,
        minute: undefined,
        score: { home: 0, away: 0 },
        periods: undefined,
        stats: undefined,
        finishedAt: undefined
      };
      const pre = getPrediction(kickoff);
      expect(card.recommendations).toEqual(pre.recommendations);
      expect(card.confidence).toBe(pre.confidence);
      expect(card.probabilities).toEqual(pre.probabilities);
    }
  });

  it('prices a published pick within reach of the market', () => {
    // A price more than twelve points away from the model is a modelling
    // mismatch, not a disagreement about the match.
    for (const fixture of fixtures) {
      for (const rec of getPrediction(fixture).recommendations) {
        expect(rec.modelProbability - 1 / rec.odds).toBeLessThanOrEqual(0.12);
      }
    }
  });

  it('keeps every period prior inside the model spread', () => {
    // A period total whose consensus view is built from a different spread than
    // the model quotes produces fake edges: the first-five-innings line once
    // read 83% against a 96% prior purely because the two standard deviations
    // disagreed. The gap must stay inside the model's own uncertainty.
    for (const fixture of fixtures) {
      const card = getPrediction(fixture);
      // Before kick-off the model and the consensus must agree closely; the
      // bound is what catches a prior built from a different spread. In play a
      // scoreboard can legitimately carry the model a long way from a kick-off
      // line, so the in-play bound only has to catch the gross mismatch class
      // this test was written for (gaps of 55-73 points).
      const limit = fixture.status === 'scheduled' ? 0.18 : 0.6;
      for (const market of card.markets) {
        if (market.group !== 'totals') continue;
        for (const outcome of market.outcomes) {
          if (typeof outcome.prior !== 'number') continue;
          expect(Math.abs(outcome.modelProbability - outcome.prior)).toBeLessThanOrEqual(limit);
        }
      }
    }
  });

  it('ranks the supporting board by model probability', () => {
    for (const fixture of fixtures) {
      const card = getPrediction(fixture);
      if (card.recommendations.length < 3) continue;
      const probabilities = card.recommendations.slice(1).map((r) => r.modelProbability);
      const sorted = [...probabilities].sort((a, b) => b - a);
      expect(probabilities).toEqual(sorted);
    }
  });
});


describe('competition scoring differentiation', () => {
  it('ranks high-scoring competitions above defensive ones', () => {
    const football = (id: string, name: string) => scoringProfile('football', id, name).total;
    // The leagues named in the model brief: Netherlands/Belgium/Scotland run
    // hotter than Argentina/Brazil/Nigeria. A single global football total used
    // to flatten this distinction and leave every board on the same over.
    for (const hot of [football('eredivisie', 'Eredivisie'), football('belgian', 'Belgian Pro League'), football('scottish', 'Scottish Premiership')]) {
      for (const cold of [football('argentina', 'Liga Profesional Argentina'), football('brasileirao', 'Brasileirao Serie A'), football('npfl', 'Nigeria Premier Football League')]) {
        expect(hot).toBeGreaterThan(cold + 0.4);
      }
    }
    // Basketball is not one number either: the NBA runs far above the WNBA,
    // which in turn runs above NCAA women's basketball.
    expect(scoringProfile('basketball', 'nba', 'NBA').total).toBeGreaterThan(scoringProfile('basketball', 'wnba', 'WNBA').total + 40);
    expect(scoringProfile('basketball', 'wnba', 'WNBA').total).toBeGreaterThan(scoringProfile('basketball', 'ncaa-w', 'NCAA Women').total + 15);
  });

  it('centres every scheduled projection on its competition total', () => {
    for (const fixture of getFixtures().filter((f) => f.status === 'scheduled')) {
      const league = fixtureLeague(fixture);
      const profile = scoringProfile(fixture.sport, fixture.leagueId, `${league.name} ${league.country ?? ''}`);
      const total = getPrediction(fixture).expectedGoals.total;
      // Rating scales are centred per competition; without that centring every
      // football total ran ~30% above its league and every basketball total
      // ~4 points above, which is what made the board over-only.
      expect(total).toBeGreaterThan(profile.total * 0.82);
      expect(total).toBeLessThan(profile.total * 1.18);
    }
  });

  it('publishes both over and under calls in every sport', () => {
    const bySport = new Map<string, { over: number; under: number; headlineUnder: number; valueUnder: number }>();
    for (const fixture of getFixtures()) {
      const card = getPrediction(fixture);
      const bucket = bySport.get(fixture.sport) ?? { over: 0, under: 0, headlineUnder: 0, valueUnder: 0 };
      for (const rec of card.recommendations) {
        if (/\bover\b/i.test(rec.selection)) bucket.over += 1;
        if (/\bunder\b/i.test(rec.selection)) bucket.under += 1;
      }
      if (/\bunder\b/i.test(card.recommended?.selection ?? '')) bucket.headlineUnder += 1;
      bucket.valueUnder += card.valueBets.filter((bet) => /\bunder\b/i.test(bet.selection)).length;
      bySport.set(fixture.sport, bucket);
    }
    for (const [sport, bucket] of bySport) {
      expect(bucket.over, `${sport} has no over projection`).toBeGreaterThan(0);
      expect(bucket.under, `${sport} has no under projection`).toBeGreaterThan(0);
    }
    expect([...bySport.values()].reduce((sum, b) => sum + b.headlineUnder, 0)).toBeGreaterThan(0);
    expect([...bySport.values()].reduce((sum, b) => sum + b.valueUnder, 0)).toBeGreaterThan(0);
    // Headline overs must exist too: the original bug was 103 over / 40 under,
    // and the first correction over-swung to zero football over headlines. A
    // small baseball slate can legitimately have no over headline, so the
    // aggregate is the guard.
    const headlineOvers = getFixtures()
      .map((f) => getPrediction(f).recommended?.selection ?? '')
      .filter((selection) => /\bover\b/i.test(selection));
    expect(headlineOvers.length).toBeGreaterThan(0);
  });
});
