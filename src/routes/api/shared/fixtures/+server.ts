import { json } from '@sveltejs/kit';
import { readCache } from '#lib/server/cache';
import type { RequestHandler } from './$types';

export const prerender = false;

const SPORTS = ['football', 'basketball', 'icehockey', 'nba', 'baseball', 'tennis'] as const;

/**
 * Cross-platform fixture distribution.
 *
 * CaveBettor's CI bundle publishes one document per sport to R2
 * (`shared/<sport>`: slim fixtures + exact team/league dictionaries + slim
 * frozen predictions). Sister E-WIN platforms (PuntersEdge, PulseOdds) read
 * these to project the same real slate — each still runs its own models on
 * top, but no platform invents or lags its own fixture universe again.
 *
 * This is the same data anonymous board visitors already receive, so the
 * endpoint is public and edge-cacheable; CORS is open for the static
 * PulseOdds client.
 */
export const GET: RequestHandler = async ({ url }) => {
  const headers = {
    'cache-control': 'public, max-age=300, s-maxage=600, stale-while-revalidate=900',
    'access-control-allow-origin': '*',
    'access-control-allow-methods': 'GET, OPTIONS'
  };
  const sport = (url.searchParams.get('sport') ?? 'index').toLowerCase();
  if (sport !== 'index' && !(SPORTS as readonly string[]).includes(sport)) {
    return json({ ok: false, error: `Unknown sport "${sport}". Use one of ${SPORTS.join(', ')}.` }, { status: 400, headers });
  }
  const hit = await readCache<unknown>(`shared/${sport}`, true).catch(() => null);
  if (!hit?.value) {
    return json(
      { ok: false, error: 'Shared feed not published yet — the next CI bundle build will create it.', sport },
      { status: 503, headers }
    );
  }
  return json(hit.value, { headers });
};

export const OPTIONS: RequestHandler = async () =>
  new Response(null, {
    status: 204,
    headers: {
      'access-control-allow-origin': '*',
      'access-control-allow-methods': 'GET, OPTIONS',
      'access-control-allow-headers': 'content-type'
    }
  });
