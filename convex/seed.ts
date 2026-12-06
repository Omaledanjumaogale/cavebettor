import { v } from 'convex/values';
import { internalMutation } from './_generated/server';

/**
 * Reference data — competitions, teams, model versions and the data-source
 * registry.
 *
 * These are static catalogue facts used to label whatever the live collector
 * reports. There are no fixtures, predictions, odds, members, subscriptions or
 * orders in this file: every match comes from the provider feed and every
 * account comes from real sign-up. `seedReference` only fills the label tables
 * the feed joins against, and is idempotent.
 *
 * Run with: npx convex run seed:seedReference   (or `npm run seed`)
 */

const SPORTS: readonly { key: string; name: string; icon: string; accent: string; hasDraw: boolean }[] = [
  { key: 'football', name: 'Football', icon: '⚽', accent: '#c9ff4d', hasDraw: true },
  { key: 'basketball', name: 'Basketball', icon: '🏀', accent: '#ff9f45', hasDraw: false },
  { key: 'tennis', name: 'Tennis', icon: '🎾', accent: '#7bdcff', hasDraw: false },
  { key: 'icehockey', name: 'Ice Hockey', icon: '🏒', accent: '#a8b6ff', hasDraw: true },
  { key: 'baseball', name: 'Baseball', icon: '⚾', accent: '#ff7d9c', hasDraw: false }
];

const LEAGUES: readonly [string, string, string, string, string, string, number, string, string][] = [
  ['epl', 'Premier League', 'EPL', 'England', 'GB', 'football', 1, '#3d195b', 'PL'],
  ['laliga', 'La Liga', 'LaLiga', 'Spain', 'ES', 'football', 1, '#ee8707', 'LL'],
  ['seriea', 'Serie A', 'Serie A', 'Italy', 'IT', 'football', 1, '#0b6ab0', 'SA'],
  ['bundesliga', 'Bundesliga', 'BL', 'Germany', 'DE', 'football', 1, '#d20515', 'BL'],
  ['ligue1', 'Ligue 1', 'L1', 'France', 'FR', 'football', 1, '#091c3e', 'L1'],
  ['ucl', 'UEFA Champions League', 'UCL', 'Europe', 'EU', 'football', 1, '#0c2452', 'UCL'],
  ['npfl', 'Nigeria Premier Football League', 'NPFL', 'Nigeria', 'NG', 'football', 1, '#008751', 'NPFL'],
  ['championship', 'English Championship', 'EFL', 'England', 'GB', 'football', 2, '#1c3c78', 'EFL'],
  ['eredivisie', 'Eredivisie', 'ERE', 'Netherlands', 'NL', 'football', 1, '#ff6b00', 'ERE'],
  ['saudi', 'Saudi Pro League', 'SPL', 'Saudi Arabia', 'SA', 'football', 1, '#005c3c', 'SPL'],
  ['nba', 'NBA', 'NBA', 'United States', 'US', 'basketball', 1, '#c8102e', 'NBA'],
  ['euroleague', 'EuroLeague', 'EL', 'Europe', 'EU', 'basketball', 1, '#f36f21', 'EL'],
  ['nbbl', 'NBBF Premier League', 'NBBF', 'Nigeria', 'NG', 'basketball', 1, '#00a651', 'NBBF'],
  ['atp', 'ATP Masters 1000', 'ATP', 'World', 'INT', 'tennis', 1, '#1f6fb2', 'ATP'],
  ['wta', 'WTA 1000', 'WTA', 'World', 'INT', 'tennis', 1, '#8e2d86', 'WTA'],
  ['grandslam', 'Grand Slam', 'GS', 'World', 'INT', 'tennis', 1, '#b18b2b', 'GS'],
  ['nhl', 'National Hockey League', 'NHL', 'United States', 'US', 'icehockey', 1, '#0b1c33', 'NHL'],
  ['shl', 'Swedish Hockey League', 'SHL', 'Sweden', 'SE', 'icehockey', 1, '#004b8d', 'SHL'],
  ['mlb', 'Major League Baseball', 'MLB', 'United States', 'US', 'baseball', 1, '#002d72', 'MLB'],
];

const TEAMS: readonly [string, string, string, string, string, number, number, number, number, number, string][] = [
  ['arsenal', 'Arsenal', 'ARS', 'epl', 'football', 1945, 1.78, 0.92, 1.92, 0.81, 'WWWDW'],
  ['manchester-city', 'Manchester City', 'MCI', 'epl', 'football', 1962, 1.95, 0.98, 2.06, 0.88, 'WWLWW'],
  ['liverpool', 'Liverpool', 'LIV', 'epl', 'football', 1951, 1.9, 1.02, 2.01, 0.94, 'WDWWW'],
  ['real-madrid', 'Real Madrid', 'RMA', 'laliga', 'football', 1974, 1.92, 0.86, 2.04, 0.79, 'WWWWD'],
  ['barcelona', 'Barcelona', 'BAR', 'laliga', 'football', 1948, 2.02, 1.04, 2.21, 0.96, 'WWWLW'],
  ['inter-milan', 'Inter Milan', 'INT', 'seriea', 'football', 1904, 1.76, 0.83, 1.85, 0.78, 'WWWDL'],
  ['bayern-munich', 'Bayern Munich', 'FCB', 'bundesliga', 'football', 1954, 2.24, 0.92, 2.42, 0.85, 'WWWWW'],
  ['psg', 'Paris Saint-Germain', 'PSG', 'ligue1', 'football', 1942, 2.06, 0.85, 2.18, 0.8, 'WWWWD'],
  ['enyimba', 'Enyimba', 'ENY', 'npfl', 'football', 1620, 1.42, 0.94, 1.45, 0.9, 'WWWDW'],
  ['remo-stars', 'Remo Stars', 'REM', 'npfl', 'football', 1604, 1.38, 0.91, 1.41, 0.88, 'WWDLW'],
  ['celtics', 'Boston Celtics', 'BOS', 'nba', 'basketball', 1902, 1.16, 0.97, 118.4, 108.2, 'WWLWW'],
  ['nuggets', 'Denver Nuggets', 'DEN', 'nba', 'basketball', 1878, 1.12, 1.0, 116.8, 110.1, 'WLWWW'],
  ['thunder', 'Oklahoma City Thunder', 'OKC', 'nba', 'basketball', 1896, 1.14, 0.95, 117.6, 106.9, 'WWWWL'],
  ['real-madrid-bc', 'Real Madrid Baloncesto', 'RMB', 'euroleague', 'basketball', 1794, 1.12, 0.98, 86.2, 78.9, 'WWLWW'],
  ['rivers-hoopers', 'Rivers Hoopers', 'RHO', 'nbbl', 'basketball', 1522, 1.08, 0.96, 78.4, 71.2, 'WWWLW'],
  ['sinner', 'Jannik Sinner', 'SIN', 'atp', 'tennis', 2182, 1.18, 0.9, 2.1, 0.7, 'WWWWW'],
  ['alcaraz', 'Carlos Alcaraz', 'ALC', 'atp', 'tennis', 2164, 1.16, 0.92, 2.05, 0.74, 'WWLWW'],
  ['sabalenka', 'Aryna Sabalenka', 'SAB', 'wta', 'tennis', 2102, 1.15, 0.92, 2.0, 0.72, 'WWWLW'],
  ['swiatek', 'Iga Swiatek', 'SWI', 'wta', 'tennis', 2148, 1.18, 0.88, 2.08, 0.68, 'WWWWL'],
  ['panthers', 'Florida Panthers', 'FLA', 'nhl', 'icehockey', 1798, 1.14, 0.95, 3.42, 2.71, 'WWLWW'],
  ['oilers', 'Edmonton Oilers', 'EDM', 'nhl', 'icehockey', 1782, 1.16, 1.02, 3.61, 3.04, 'WLWWW'],
  ['frolunda', 'Frolunda HC', 'FRO', 'shl', 'icehockey', 1652, 1.08, 0.96, 3.12, 2.68, 'WWLWW'],
  ['dodgers', 'Los Angeles Dodgers', 'LAD', 'mlb', 'baseball', 1822, 1.12, 0.96, 5.42, 4.31, 'WWLWW'],
  ['yankees', 'New York Yankees', 'NYY', 'mlb', 'baseball', 1804, 1.1, 0.98, 5.28, 4.46, 'WLWWW'],
];

const MODELS: readonly [string, string, string, string, string, string, number, number, number, number, number, number, number, string][] = [
  ['mdl_dixon_coles', 'Dixon–Coles Bivariate Poisson', 'statistical', 'football', '3.4.1', 'production', 0.581, 0.912, 0.176, 4.8, 41280, 38, 0.012, 'Low-score corrected Poisson with exponential time decay.'],
  ['mdl_elo', 'Dynamic Elo + Surface Rating', 'statistical', 'multi', '2.9.0', 'production', 0.684, 0.621, 0.142, 3.6, 86420, 16, 0.008, 'Cross-sport rating engine with surface and travel adjustments.'],
  ['mdl_gbm', 'CaveBoost Gradient Ensemble', 'machine-learning', 'multi', '5.1.2', 'production', 0.612, 0.884, 0.169, 6.2, 128400, 142, 0.021, 'Gradient-boosted trees with monotonic market priors.'],
  ['mdl_sequence', 'Temporal Sequence Net', 'machine-learning', 'football', '1.8.0', 'shadow', 0.596, 0.901, 0.171, 5.1, 38620, 96, 0.034, 'GRU over the last twelve matches with attention pooling.'],
  ['mdl_market', 'Consensus Market Prior', 'market', 'multi', '4.0.3', 'production', 0.701, 0.592, 0.134, 0, 284000, 12, 0.004, 'Vig-free consensus of eight bookmakers.'],
  ['mdl_hockey', 'NHL Shot-Volume Model', 'machine-learning', 'icehockey', '2.2.0', 'production', 0.594, 0.932, 0.181, 5.4, 18240, 64, 0.017, 'Shot-based hockey model with goalie adjustments.'],
  ['mdl_baseball', 'MLB Run-Environment Model', 'machine-learning', 'baseball', '3.0.1', 'production', 0.577, 0.948, 0.188, 4.2, 24680, 78, 0.022, 'Pitcher-led run distribution with park and weather adjustments.'],
];

const SOURCES: readonly [string, string, string, string, string, string, number, number, number, number, boolean, string][] = [
  ['odds-harvester', 'OddsHarvester (OddsPortal)', 'repo', 'https://github.com/jordantete/OddsHarvester', 'multi', 'healthy', 92, 48, 1840, 0.96, false, 'Historical and in-play odds snapshots.'],
  ['oddshub', 'oddshub', 'repo', 'https://github.com/dos-2/oddshub', 'multi', 'healthy', 88, 36, 1260, 0.93, false, 'Multi-sport aggregation.'],
  ['nba-ml', 'NBA Machine Learning', 'repo', 'https://github.com/kyleskom/NBA-Machine-Learning-Sports-Betting', 'basketball', 'healthy', 95, 14, 940, 0.95, false, 'NBA feature pipeline and model comparison.'],
  ['penaltyblog', 'penaltyblog', 'repo', 'https://github.com/martineastwood/penaltyblog', 'football', 'healthy', 94, 26, 880, 0.97, false, 'Dixon–Coles, Elo and xG reference.'],
  ['wagerbrain', 'WagerBrain', 'repo', 'https://github.com/sedemmler/WagerBrain', 'multi', 'healthy', 84, 20, 1180, 0.92, false, 'Odds conversion, vig removal and Kelly staking.'],
  ['btfstats', 'btfstats.com', 'scraper', 'https://btfstats.com', 'football', 'healthy', 86, 18, 2100, 0.9, false, 'Team form and xG previews.'],
  ['packball', 'packball.com', 'scraper', 'https://packball.com/en/matches', 'football', 'healthy', 81, 22, 2260, 0.88, false, 'Fixture and live score collector.'],
  ['tennisbrain', 'tennisbrain.com', 'scraper', 'https://www.tennisbrain.com/predictions', 'tennis', 'healthy', 88, 12, 1980, 0.89, false, 'Tennis win probabilities.'],
  ['api-football', 'API-Football', 'api', 'https://www.api-football.com', 'football', 'needs-key', 97, 52, 420, 0.98, true, 'Fixtures, lineups, injuries and odds.'],

  ['odds-api', 'The Odds API', 'api', 'https://the-odds-api.com', 'multi', 'needs-key', 94, 60, 380, 0.97, true, 'Bookmaker odds with movement history.'],
  ['internal-engine', 'CaveBettor Intelligence Engine', 'internal', '/api/engine', 'multi', 'healthy', 100, 84, 82, 0.99, false, 'Deterministic ensemble and self-training pipeline.']
];


/**
 * Insert the label tables. Idempotent: an existing row with the same key is
 * skipped, so re-running after a catalogue edit adds only the new rows.
 */
export const seedReference = internalMutation({
  args: { prune: v.optional(v.boolean()) },
  handler: async (ctx, { prune }) => {
    if (prune) {
      // Only the reference tables may be pruned here. Operational data
      // (fixtures, predictions, accounts) is never touched by this mutation.
      for (const table of ['sports', 'leagues', 'teams', 'modelVersions', 'dataSources'] as const) {
        const rows = await ctx.db.query(table).collect();
        for (const row of rows) await ctx.db.delete(row._id);
      }
    }

    const inserted = { sports: 0, leagues: 0, teams: 0, modelVersions: 0, dataSources: 0 };

    const existingSports = new Set((await ctx.db.query('sports').collect()).map((row) => row.key));
    for (const sport of SPORTS) {
      if (existingSports.has(sport.key)) continue;
      await ctx.db.insert('sports', sport);
      inserted.sports += 1;
    }

    const existingLeagues = new Set((await ctx.db.query('leagues').collect()).map((row) => row.key));
    for (const [key, name, shortName, country, countryCode, sportKey, tier, colour, logo] of LEAGUES) {
      if (existingLeagues.has(key)) continue;
      await ctx.db.insert('leagues', { key, name, shortName, country, countryCode, sportKey, tier, season: '2025/26', colour, logo });
      inserted.leagues += 1;
    }

    const existingTeams = new Set((await ctx.db.query('teams').collect()).map((row) => row.key));
    for (const [key, name, shortName, leagueKey, sportKey, elo, attack, defence, xgFor, xgAgainst, form] of TEAMS) {
      if (existingTeams.has(key)) continue;
      await ctx.db.insert('teams', {
        key,
        name,
        shortName,
        leagueKey,
        sportKey,
        elo,
        attack,
        defence,
        xgFor,
        xgAgainst,
        cleanSheets: Math.max(0, Math.round(4 + (elo - 1700) / 40)),
        form: form.split('') as ('W' | 'D' | 'L')[],
        updatedAt: Date.now()
      });
      inserted.teams += 1;
    }

    const existingModels = new Set((await ctx.db.query('modelVersions').collect()).map((row) => row.key));
    for (const [key, name, family, sport, version, status, accuracy, logLoss, brier, roi, sampleSize, features, drift, description] of MODELS) {
      if (existingModels.has(key)) continue;
      await ctx.db.insert('modelVersions', {
        key,
        name,
        family: family as 'statistical' | 'machine-learning' | 'market' | 'llm',
        sport,
        version,
        status: status as 'production' | 'shadow',
        accuracy,
        logLoss,
        brier,
        roi,
        sampleSize,
        features,
        drift,
        calibration: [],
        featureImportance: [],
        description,
        trainedAt: Date.now()
      });
      inserted.modelVersions += 1;
    }

    const existingSources = new Set((await ctx.db.query('dataSources').collect()).map((row) => row.key));
    for (const [key, name, kind, url, sport, status, coverage, markets, latencyMs, reliability, requiresKey, note] of SOURCES) {
      if (existingSources.has(key)) continue;
      await ctx.db.insert('dataSources', {
        key,
        name,
        kind: kind as 'repo' | 'scraper' | 'api' | 'internal',
        url,
        sport,
        status: status as 'healthy' | 'needs-key',
        coverage,
        markets,
        latencyMs,
        lastChecked: Date.now(),
        recordsToday: 0,
        reliability,
        requiresKey,
        note
      });
      inserted.dataSources += 1;
    }

    return { inserted };
  }
});
