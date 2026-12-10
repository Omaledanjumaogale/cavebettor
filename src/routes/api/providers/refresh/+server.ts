import { json } from '@sveltejs/kit';
import { refreshLearning } from '#lib/server/learning';
import { syncSecret } from '#lib/server/live';
import { FEED_SPORTS, collectionPlan, feedMeta, mergedFixtures, refreshProviderFeed, refreshLiveNow } from '#lib/server/feed';
import { refreshMarketPrices } from '#lib/server/providers/marketFeed';
import { apiFootballSportUsage, budgetSnapshot } from '#lib/server/providers/budget';
import { recentProviderCalls, type ApiFootballSport } from '#lib/server/providers/apiFootball';
import type { RequestHandler } from './$types';

export const prerender = false;

function authorised(request: Request): boolean {
  const expected = syncSecret();
  const supplied = request.headers.get('x-cavebettor-sync-secret') ?? '';
  let diff = expected.length ^ supplied.length;
  for (let i = 0; i < expected.length; i++) diff |= expected.charCodeAt(i) ^ (supplied.charCodeAt(i) || 0);
  return Boolean(expected) && diff === 0;
}

function parseSport(value: string | null | undefined): ApiFootballSport | null {
  const sport = (value ?? '').trim().toLowerCase();
  return (FEED_SPORTS as string[]).includes(sport) ? (sport as ApiFootballSport) : null;
}

/**
 * Decide what the collector should spend on this tick.
 *
 * The policy itself lives in the feed module so the scheduled collector and
 * the background revalidation cannot drift apart; this is the route's view of
 * the same decision.
 */
async function autoPlan(sport?: ApiFootballSport | null): Promise<{ mode: 'full' | 'live' | 'idle'; reason: string }> {
  return collectionPlan(sport);
}

/**
 * GET /api/providers/refresh — read-only view of the collector state.
 */
export const GET: RequestHandler = async ({ url }) => {
  const plan = await autoPlan(parseSport(url.searchParams.get('sport')));
  const [snapshot, sports, meta] = await Promise.all([budgetSnapshot(), apiFootballSportUsage(), feedMeta()]);
  return json({
    ok: true,
    feed: meta,
    plan,
    budgets: snapshot,
    apiFootballBySport: sports,
    note: 'Provider calls only happen from the scheduled collector or the guarded background revalidation. Page loads read the R2 cache.'
  });
};

/**
 * POST /api/providers/refresh
 *
 * Called by the scheduled collection worker and by the owner console. Omit the
 * body to let the budget planner decide; force a mode with `{ mode: 'full' }`
 * or `{ mode: 'live' }`. Pass `sport` to scope the run to one sport, which the
 * collector does so each invocation stays inside the Workers subrequest cap.
 * Every provider call is still gated by the ledger.
 */
export const POST: RequestHandler = async ({ request, locals }) => {
  const allowed = authorised(request) || locals.user?.role === 'super_admin';
  if (!allowed) return json({ ok: false, error: 'Unauthorized' }, { status: 401 });

  const body = (await request.json().catch(() => ({}))) as {
    mode?: 'full' | 'live' | 'auto';
    sport?: string;
    fixtures?: boolean;
    live?: boolean;
    markets?: boolean;
    liveOnly?: boolean;
  };

  const sport = parseSport(body.sport);
  if (body.sport && !sport) {
    return json({ ok: false, error: `Unknown sport "${body.sport}". Use one of ${FEED_SPORTS.join(', ')}.` }, { status: 400 });
  }
  const sports = sport ? [sport] : undefined;

  let mode: 'full' | 'live' | 'idle' = 'full';
  let reason = 'explicit request';
  if (body.mode === 'full' || body.fixtures === true) {
    mode = 'full';
  } else if (body.mode === 'live' || body.liveOnly === true || body.live === true) {
    mode = 'live';
  } else {
    const plan = await autoPlan(sport);
    mode = plan.mode;
    reason = plan.reason;
  }

  const started = Date.now();
  let feed = null;
  let liveRows = 0;

  if (mode === 'full') {
    feed = await refreshProviderFeed({ sports });
  } else if (mode === 'live') {
    liveRows = await refreshLiveNow({ sports });
    feed = await feedMeta();
  }

  // Market prices are optional: the odds allowance is monthly, so they are
  // refreshed on their own cadence and only for competitions with fixtures.
  let markets: { provider: 'none' | 'the-odds-api' | 'odd-api'; prices: number } = { provider: 'none', prices: 0 };
  if (body.markets === true) {
    const universe = await mergedFixtures();
    const bundle = await refreshMarketPrices(universe.fixtures);
    markets = { provider: bundle.provider, prices: bundle.prices.length };
  }

  // Settled fixtures train the model. This runs at most once every twenty
  // minutes (memoised) and never blocks the collection response on failure.
  const learning = await refreshLearning().catch(() => null);

  const [snapshot, sportsUsage, meta] = await Promise.all([budgetSnapshot(), apiFootballSportUsage(), feedMeta()]);

  return json({
    ok: true,
    mode,
    reason,
    sport: sport ?? 'all',
    liveRows,
    feed: feed ?? meta,
    markets,
    budgets: snapshot,
    apiFootballBySport: sportsUsage,
    providerCalls: recentProviderCalls(),
    learning: learning
      ? { settled: learning.settled, accuracy: learning.accuracy, buckets: learning.buckets.length, generatedAt: learning.generatedAt }
      : null,
    durationMs: Date.now() - started,
    storage: 'r2',
    at: new Date().toISOString()
  });
};
