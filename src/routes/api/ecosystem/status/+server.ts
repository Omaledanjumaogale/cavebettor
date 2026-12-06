import { json } from '@sveltejs/kit';
import { env as privateEnv } from '$env/dynamic/private';
import { env as publicEnv } from '$env/dynamic/public';
import { appUrl, ECOSYSTEM, hubUrl } from '#lib/ecosystem';
import { convexConfigured } from '#lib/server/live';
import { gurubotConfigured, gurubotHealth } from '#lib/server/gurubot';
import type { RequestHandler } from './$types';

export const prerender = false;

async function hubHealth(url: string, timeoutMs = 2_500) {
  const started = Date.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(`${url}/api/health`, { signal: controller.signal, headers: { accept: 'application/json' } });
    const body = (await res.json().catch(() => ({}))) as { status?: string; service?: string };
    return {
      url,
      ok: res.ok && (body.status === 'ok' || body.status === 'operational'),
      status: body.status || (res.ok ? 'unknown' : `http-${res.status}`),
      service: body.service || 'ewin-hub',
      latencyMs: Date.now() - started
    };
  } catch {
    return { url, ok: false, status: 'unreachable', service: 'ewin-hub', latencyMs: Date.now() - started };
  } finally {
    clearTimeout(timer);
  }
}

export const GET: RequestHandler = async ({ url }) => {
  const hub = hubUrl(privateEnv.EWIN_SITE_URL);
  const [gurubot, hubState] = await Promise.all([gurubotHealth(2_500), hubHealth(hub)]);
  return json(
    {
      app: { id: ECOSYSTEM.id, name: ECOSYSTEM.name, version: ECOSYSTEM.version, url: appUrl(url.origin) },
      hub: { ...hubState, configured: Boolean(hub) },
      gurubot: { ...gurubot, configured: gurubotConfigured() },
      convex: {
        configured: convexConfigured(),
        url: publicEnv.PUBLIC_CONVEX_URL || process.env.PUBLIC_CONVEX_URL || null
      },
      wallet: {
        configured: Boolean(privateEnv.EWIN_CONVEX_SITE_URL || process.env.EWIN_CONVEX_SITE_URL),
        bridge: 'hmac-v1'
      }
    },
    { headers: { 'cache-control': 'public, max-age=60, s-maxage=120' } }
  );
};
