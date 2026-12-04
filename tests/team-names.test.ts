import { describe, expect, it } from 'vitest';
import { compactFeed, expandFeed } from '#lib/server/feed';
import { registerTeam } from '#lib/data/registry';
import { TEAM_MAP } from '#lib/data/catalog';
import type { Fixture, Team } from '#lib/types';

function team(id: string, name: string, sport = 'football'): Team {
  return {
    id,
    name,
    shortName: name.slice(0, 3).toUpperCase(),
    leagueId: 'test-league',
    sport: sport as Team['sport'],
    elo: 1500,
    attack: 1,
    defence: 1,
    form: ['W', 'D', 'L', 'W', 'D'],
    xgFor: 1.2,
    xgAgainst: 1.2,
    cleanSheets: 4,
    badges: []
  };
}

function fixture(id: string, home: Team, away: Team, overrides: Partial<Fixture> = {}): Fixture {
  return {
    id,
    sport: 'football',
    leagueId: 'test-league',
    homeId: home.id,
    awayId: away.id,
    kickoff: '2026-12-05T15:00:00.000Z',
    status: 'scheduled',
    score: { home: 0, away: 0 },
    minute: null,
    period: '',
    finishedAt: null,
    homeTeam: home,
    awayTeam: away,
    ...overrides
  } as Fixture;
}

const ARSENAL = team('football-42', 'Arsenal');
const CHELSEA = team('football-49', 'Chelsea');

describe('team names survive the feed round-trip', () => {
  it('compactFeed writes a complete team dictionary even for rows stripped of embedded records', () => {
    // Row without name-bearing records (a carried live row) must borrow from
    // the registry so the written dictionary covers its own fixtures.
    TEAM_MAP[ARSENAL.id] = { ...ARSENAL };
    TEAM_MAP[CHELSEA.id] = { ...CHELSEA };
    const bare = {
      id: 'af_football_1',
      sport: 'football',
      leagueId: 'test-league',
      homeId: ARSENAL.id,
      awayId: CHELSEA.id,
      kickoff: '2026-12-05T15:00:00.000Z',
      status: 'live',
      score: { home: 1, away: 0 }
    } as Fixture;
    const doc = compactFeed([bare]);
    expect(doc.teams[ARSENAL.id]?.name).toBe('Arsenal');
    expect(doc.teams[CHELSEA.id]?.name).toBe('Chelsea');
  });

  it('expandFeed repairs rows whose document dictionary carries their names', () => {
    const doc = compactFeed([fixture('af_football_2', ARSENAL, CHELSEA)]);
    const raw = { value: { ...doc, fixtures: doc.fixtures.map((f) => ({ ...f, homeTeam: undefined, awayTeam: undefined })) } };
    const rows = expandFeed(raw);
    expect(rows[0].homeTeam?.name).toBe('Arsenal');
    expect(rows[0].awayTeam?.name).toBe('Chelsea');
  });

  it('expandFeed never leaves identifier placeholders for ids seen with real names', () => {
    // First read learns the exact names; a later doc missing them must repair.
    expandFeed({ value: compactFeed([fixture('af_football_3', ARSENAL, CHELSEA)]) });
    const nameless = {
      id: 'af_football_4',
      sport: 'football',
      leagueId: 'test-league',
      homeId: ARSENAL.id,
      awayId: CHELSEA.id,
      kickoff: '2026-12-05T16:00:00.000Z',
      status: 'live',
      score: { home: 2, away: 1 }
    } as Fixture;
    const doc = { v: 2, fixtures: [nameless], teams: {}, leagues: {} };
    const rows = expandFeed({ value: doc });
    expect(rows[0].homeTeam?.name).toBe('Arsenal');
    expect(rows[0].awayTeam?.name).toBe('Chelsea');
  });

  it('registerTeam refuses to overwrite a real name with a positional fallback', () => {
    TEAM_MAP[ARSENAL.id] = { ...ARSENAL };
    const positional = { ...ARSENAL, name: 'Football team #42', shortName: '#42' };
    const result = registerTeam(positional);
    expect(result.name).toBe('Arsenal');
  });
});
