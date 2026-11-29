import { resolveTeam } from '#lib/data/registry';
import type { Fixture, Market, MarketOutcome } from '#lib/types';

export type Grade = 'won' | 'lost' | 'void' | null;

/** Internal: graders answer yes/no questions, so booleans flow through. */
type RawGrade = boolean | 'won' | 'lost' | 'void' | null;

const fromBool = (value: RawGrade): Grade =>
  value === true ? 'won' : value === false ? 'lost' : value;

type Side = 'home' | 'draw' | 'away';

interface Context {
  fixture: Fixture;
  home: string;
  away: string;
  shortHome: string;
  shortAway: string;
  homeScore: number;
  awayScore: number;
  total: number;
  margin: number;
}

const normalise = (value: string) =>
  value
    .toLowerCase()
    .replace(/[−–—]/g, '-')
    .replace(/\s+/g, ' ')
    .trim();

/** Catalogue and provider fixtures both resolve to a display name. */
function contextOf(fixture: Fixture): Context {
  const homeTeam = fixture.homeTeam ?? resolveTeam(fixture.homeId, fixture.leagueId);
  const awayTeam = fixture.awayTeam ?? resolveTeam(fixture.awayId, fixture.leagueId);
  return {
    fixture,
    home: normalise(homeTeam?.name ?? fixture.homeId),
    away: normalise(awayTeam?.name ?? fixture.awayId),
    shortHome: normalise(homeTeam?.shortName ?? homeTeam?.name ?? fixture.homeId),
    shortAway: normalise(awayTeam?.shortName ?? awayTeam?.name ?? fixture.awayId),
    homeScore: fixture.score.home,
    awayScore: fixture.score.away,
    total: fixture.score.home + fixture.score.away,
    margin: fixture.score.home - fixture.score.away
  };
}

function startsWithName(label: string, value: string): boolean {
  if (!value) return false;
  return label === value || label.startsWith(`${value} `) || label.startsWith(`${value}-`) || label.startsWith(`${value}+`);
}

function sideOf(label: string, ctx: Context): Side | null {
  const value = normalise(label);
  if (!value) return null;
  if (/^(draw|tie|x)(?:\b|$)/.test(value)) return 'draw';
  if (startsWithName(value, ctx.home) || startsWithName(value, ctx.shortHome)) return 'home';
  if (startsWithName(value, ctx.away) || startsWithName(value, ctx.shortAway)) return 'away';
  if (/^home\b/.test(value)) return 'home';
  if (/^away\b/.test(value)) return 'away';
  // Last resort for bookmaker-style labels that put a qualifier before the
  // team ("To win: Arsenal"). Full names only, so a short name cannot match
  // the wrong side of a Manchester derby.
  if (ctx.home.length > 4 && value.includes(ctx.home)) return 'home';
  if (ctx.away.length > 4 && value.includes(ctx.away)) return 'away';
  return null;
}

const resultSide = (margin: number): Side => (margin > 0 ? 'home' : margin < 0 ? 'away' : 'draw');

function periodScore(ctx: Context, id: string): { home: number; away: number } | null {
  const periods = ctx.fixture.periods ?? [];
  const wanted = (() => {
    if (id === 'ht' || id === 'h1') return /(half ?time|first half|1st half|^ht$|^h1$)/;
    if (id === 'f5') return /(first 5|1st 5|f5)/;
    if (id === 'set1') return /(first set|set 1|set1)/;
    const quarter = /^q([1-9])$/.exec(id);
    if (quarter) return new RegExp(`(quarter|q) ?${quarter[1]}\\b`);
    const period = /^p([1-9])$/.exec(id);
    if (period) return new RegExp(`(period|p) ?${period[1]}\\b`);
    return null;
  })();
  if (wanted) {
    const found = periods.find((row) => wanted.test(normalise(row.label)));
    if (found) return { home: found.home, away: found.away };
  }
  if (id === 'f5' && ctx.fixture.detail?.firstFive) return ctx.fixture.detail.firstFive;
  if (id === 'set1') {
    const set = ctx.fixture.detail?.sets?.[0];
    if (set) return set;
  }
  return null;
}

function halfTimeScore(ctx: Context): { home: number; away: number } | null {
  return periodScore(ctx, 'ht');
}

function lineFrom(label: string): number | null {
  const value = normalise(label);
  const signed = /([+-])\s*(\d+(?:\.\d+)?)/.exec(value);
  if (signed) return Number(signed[2]) * (signed[1] === '+' ? 1 : -1);
  const tail = /(?:^|\s)(\d+(?:\.\d+)?)\s*$/.exec(value);
  return tail ? Number(tail[1]) : null;
}

function overUnder(label: string, actual: number): RawGrade {
  const value = normalise(label);
  const match = /\b(over|under)\s+(\d+(?:\.\d+)?)/.exec(value);
  if (!match) return null;
  const line = Number(match[2]);
  if (actual === line) return 'void';
  const over = match[1] === 'over';
  return over ? actual > line : actual < line;
}

function exactScore(label: string): { home: number; away: number } | null {
  const match = /(\d+)\s*[-]\s*(\d+)/.exec(normalise(label));
  return match ? { home: Number(match[1]), away: Number(match[2]) } : null;
}

function exactTotal(label: string): { min: number; open: boolean } | null {
  const value = normalise(label);
  const open = /^(\d+)\+$/.exec(value);
  if (open) return { min: Number(open[1]), open: true };
  if (/^\d+$/.test(value)) return { min: Number(value), open: false };
  return null;
}

/** Team names in margin bands are needed, so keep the context-aware parser. */
function bandOf(label: string, ctx: Context): { side: Side | null; lo: number; hi: number; open: boolean } | null {
  const value = normalise(label);
  const open = /(?:^|\s)(\d+)\+\s*$/.exec(value);
  const source = open ?? /(\d+)\s*-\s*(\d+)/.exec(value);
  if (!source) return null;
  const prefix = value.slice(0, source.index).trim();
  return {
    side: prefix ? sideOf(prefix, ctx) : null,
    lo: Number(source[1]),
    hi: open ? Number.POSITIVE_INFINITY : Number(source[2]),
    open: Boolean(open)
  };
}

function periodForTotals(id: string): string | null {
  if (id === 'h1total') return 'h1';
  if (id === 'set1games') return 'set1';
  if (id === 'httotal') return 'ht';
  const match = /^(q[1-9]|p[1-9]|f5)total$/.exec(id);
  return match ? match[1] : null;
}

function tennisGames(ctx: Context): number | null {
  const sets = ctx.fixture.detail?.sets;
  if (sets?.length) return sets.reduce((sum, set) => sum + set.home + set.away, 0);
  const periods = ctx.fixture.periods ?? [];
  if (!periods.length) return null;
  return periods.reduce((sum, row) => sum + row.home + row.away, 0);
}

function handicap(ctx: Context, label: string, margin: number): RawGrade {
  const line = lineFrom(label);
  const side = sideOf(label, ctx);
  if (line === null || side === null || side === 'draw') return null;
  const adjusted = (side === 'home' ? margin : -margin) + line;
  if (adjusted === 0) return 'void';
  return adjusted > 0;
}

function periodResult(ctx: Context, id: string, selection: string): RawGrade {
  const score = periodScore(ctx, id);
  if (!score) return null;
  const side = sideOf(selection, ctx);
  if (!side) return null;
  return resultSide(score.home - score.away) === side;
}

function gradeOne(ctx: Context, market: Market, outcome: MarketOutcome): RawGrade {
  const id = market.id;
  const selection = outcome.label;
  const label = normalise(selection);

  if (id === 'cs') {
    if (label === 'any other') {
      const actual = { home: ctx.homeScore, away: ctx.awayScore };
      const listed = new Set(
        market.outcomes
          .map((row) => exactScore(row.label))
          .filter((row): row is { home: number; away: number } => Boolean(row))
          .map((row) => `${row.home}-${row.away}`)
      );
      return listed.has(`${actual.home}-${actual.away}`) ? 'lost' : 'won';
    }
    const actual = exactScore(selection);
    return actual ? actual.home === ctx.homeScore && actual.away === ctx.awayScore : null;
  }

  if (id === 'totalexact') {
    const band = exactTotal(selection);
    if (!band) return null;
    return band.open ? (ctx.total >= band.min ? 'won' : 'lost') : ctx.total === band.min;
  }

  if (id === 'margin') {
    const band = bandOf(selection, ctx);
    if (!band || !band.side || band.side === 'draw') return null;
    if (resultSide(ctx.margin) !== band.side) return 'lost';
    const size = Math.abs(ctx.margin);
    return size >= band.lo && size <= band.hi;
  }

  if (id === 'totalband') {
    const band = bandOf(selection, ctx);
    if (!band) return null;
    return ctx.total >= band.lo && ctx.total <= band.hi;
  }

  if (id === 'htft') {
    const half = halfTimeScore(ctx);
    if (!half) return null;
    const parts = selection.split('/');
    if (parts.length !== 2) return null;
    const ht = sideOf(parts[0], ctx);
    const ft = sideOf(parts[1], ctx);
    if (!ht || !ft) return null;
    return resultSide(half.home - half.away) === ht && resultSide(ctx.margin) === ft;
  }

  if (id === 'sets') {
    const actual = exactScore(selection);
    return actual ? actual.home === ctx.homeScore && actual.away === ctx.awayScore : null;
  }

  if (id === 'set1') return periodResult(ctx, 'set1', selection);

  if (id === 'set1games') {
    const set = periodScore(ctx, 'set1');
    return set ? overUnder(selection, set.home + set.away) : null;
  }

  if (id === 'sethcp') return handicap(ctx, selection, ctx.margin);

  if (id === 'gamehcp') {
    const games = tennisGames(ctx);
    if (games === null) return null;
    const sets = ctx.fixture.detail?.sets;
    const gamesMargin = sets?.length
      ? sets.reduce((sum, set) => sum + set.home - set.away, 0)
      : (ctx.fixture.periods ?? []).reduce((sum, set) => sum + set.home - set.away, 0);
    return handicap(ctx, selection, gamesMargin);
  }

  if (/^teamtotal-/.test(id)) {
    const side = id.includes('teamtotal-away') ? 'away' : 'home';
    const actual = side === 'home' ? ctx.homeScore : ctx.awayScore;
    return overUnder(selection, actual);
  }

  const periodTotal = periodForTotals(id);
  if (periodTotal) {
    const score = periodScore(ctx, periodTotal);
    return score ? overUnder(selection, score.home + score.away) : null;
  }

  if (id === 'games' || /^games\d+/.test(id)) {
    const games = ctx.fixture.sport === 'tennis' ? tennisGames(ctx) : ctx.total;
    return games === null ? null : overUnder(selection, games);
  }

  if (id === 'ou' || /^ou\d/.test(id) || id === 'total' || /^total\d/.test(id)) {
    return overUnder(selection, ctx.total);
  }

  if (/^(ah|handicap|spread|puck|runline)/.test(id)) {
    return handicap(ctx, selection, ctx.margin);
  }

  if (id === 'btts') {
    if (label.startsWith('yes')) return ctx.homeScore > 0 && ctx.awayScore > 0;
    if (label.startsWith('no')) return !(ctx.homeScore > 0 && ctx.awayScore > 0);
    return null;
  }

  if (id === 'dc') {
    const parts = selection.split(/\s+or\s+/i);
    if (parts.length < 2) return null;
    const sides = parts.map((part) => sideOf(part, ctx));
    if (sides.some((side) => !side)) return null;
    return sides.includes(resultSide(ctx.margin));
  }

  if (id === 'dnb') {
    if (ctx.margin === 0) return 'void';
    const side = sideOf(selection, ctx);
    return side ? resultSide(ctx.margin) === side : null;
  }

  if (id === '1x2' || id === 'ml') {
    if (ctx.margin === 0 && id === 'ml') {
      return /^(draw|tie)/.test(label) ? 'won' : null;
    }
    const side = sideOf(selection, ctx);
    return side ? resultSide(ctx.margin) === side : null;
  }

  // Period result markets: ht, h1, q1..q4, p1..p3, f5. Also the tennis
  // first-set market, which is generated as `set1`.
  if (/^(ht|h1|q[1-9]|p[1-9]|f5)$/.test(id)) return periodResult(ctx, id, selection);

  return null;
}

export function gradeMarket(fixture: Fixture, market: Market): Record<string, Grade> {
  const grades: Record<string, Grade> = {};
  if (fixture.status !== 'finished') {
    for (const outcome of market.outcomes) grades[outcome.id] = null;
    return grades;
  }
  const ctx = contextOf(fixture);
  for (const outcome of market.outcomes) grades[outcome.id] = fromBool(gradeOne(ctx, market, outcome));
  return grades;
}

export function gradeOutcome(fixture: Fixture, market: Market, outcome: MarketOutcome): Grade {
  if (fixture.status !== 'finished') return null;
  return fromBool(gradeOne(contextOf(fixture), market, outcome));
}

/** Grade a published selection without the full market context. */
export function gradeSelection(fixture: Fixture, marketId: string, selection: string): Grade {
  if (fixture.status !== 'finished') return null;
  const market: Market = {
    id: marketId,
    group: 'match',
    label: marketId,
    outcomes: [
      {
        id: 'selection',
        label: selection,
        modelProbability: 0,
        fairOdds: 0,
        bookOdds: 0,
        bestBook: '',
        edge: 0,
        kelly: 0,
        trend: 0,
        confidence: 0,
        value: false
      }
    ],
    bookmakerCount: 0,
    updatedAt: new Date(0).toISOString()
  };
  return fromBool(gradeOne(contextOf(fixture), market, market.outcomes[0]));
}

export function gradeSummary(grades: Record<string, Grade>): { won: number; lost: number; void: number; ungraded: number } {
  const values = Object.values(grades);
  return {
    won: values.filter((value) => value === 'won').length,
    lost: values.filter((value) => value === 'lost').length,
    void: values.filter((value) => value === 'void').length,
    ungraded: values.filter((value) => value === null).length
  };
}
