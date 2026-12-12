import { json } from '@sveltejs/kit';
import * as env from '$app/env/private';
import * as publicEnv from '$app/env/public';
// (No engine import: health reports collected coverage only.)
import { DATA_SOURCES, MODELS } from '#lib/data/catalog';
import { convexConfigured, liveSyncStatus, readSnapshot } from '#lib/server/live';
import { feedMeta, mergedFixtures } from '#lib/server/feed';
import { ECOSYSTEM, appUrl, ecosystemDescriptor, hubUrl } from '#lib/ecosystem';
import { gurubotConfigured, gurubotUrl } from '#lib/server/gurubot';
import type { Fixture } from '#lib/types';
import type { RequestHandler } from './$types';

export const prerender = false;

export const GET: RequestHandler = async () => {
  const [snap, wire, meta] = await Promise.all([readSnapshot<Fixture[]>('fixtures'), mergedFixtures(), feedMeta()]);
  // Health reports the REAL provider universe only. Simulated engine counts
  // must never masquerade as live coverage (the Convex snapshot is built
  // from this same real feed, so it is used only when it holds real rows).
  const fixtures = wire.fixtures.length ? wire.fixtures : (snap?.filter((f) => f.source !== 'engine') ?? []);
  const sync: any = await liveSyncStatus();
  const llmProvider = gurubotConfigured()
    ? 'gurubot'
    : env.AGNES_AI_KEY || process.env.AGNES_AI_KEY
      ? 'agnes'
      : env.OPENAI_API_KEY || process.env.OPENAI_API_KEY
        ? 'openai'
        : 'grounded-template';
  return json({
    status: 'ok',
    service: 'cavebettor',
    version: ECOSYSTEM.version,
    time: new Date().toISOString(),
    engine: 'CaveBettor Ensemble v7.3',
    source: wire.providerCount > 0 ? 'api-sports' : snap?.some((f) => f.source !== 'engine') ? 'convex-live' : 'provider-empty',
    fixtures: fixtures.length,
    live: fixtures.filter((f) => f.status === 'live' || f.status === 'halftime').length,
    providerFixtures: wire.providerCount,
    competitions: meta?.leagues ?? 0,
    sports: Object.keys(meta?.sports ?? {}),
    feed: meta
      ? { generatedAt: meta.generatedAt, ageMs: meta.ageMs, stale: meta.stale, requests: meta.requests }
      : null,
    models: MODELS.filter((m) => m.status === 'production').length,
    sources: DATA_SOURCES.length,
    llm: llmProvider,
    llmModel: env.AGNES_MODEL || process.env.AGNES_MODEL || env.OPENAI_MODEL || process.env.OPENAI_MODEL || null,
    convex: convexConfigured() ? 'configured' : 'local-engine',
    convexSync: sync?.state
      ? { lastSyncedAt: sync.state.lastSyncedAt, fixtures: sync.state.fixtures, predictions: sync.state.predictions, valueSelections: sync.state.valueSelections }
      : null,
    auth: {
      google: Boolean(env.GOOGLE_CLIENT_ID || process.env.GOOGLE_CLIENT_ID),
      github: Boolean(env.GITHUB_CLIENT_ID || process.env.GITHUB_CLIENT_ID),
      ewin: Boolean(env.EWIN_CONVEX_SITE_URL || process.env.EWIN_CONVEX_SITE_URL),
      admin: Boolean(env.SUPER_ADMIN_EMAIL || process.env.SUPER_ADMIN_EMAIL)
    },
    site: publicEnv.PUBLIC_SITE_URL || process.env.PUBLIC_SITE_URL || null,
    currency: 'NGN',
    pwa: {
      installable: true,
      manifest: '/manifest.webmanifest',
      serviceWorker: '/sw.js',
      startUrl: '/dashboard?source=pwa',
      display: 'standalone',
      offlineFallback: '/offline'
    },
    ecosystem: {
      appId: ECOSYSTEM.id,
      hub: hubUrl(env.EWIN_SITE_URL),
      descriptor: '/api/ecosystem/manifest',
      sso: Boolean(env.EWIN_CONVEX_SITE_URL || process.env.EWIN_CONVEX_SITE_URL),
      version: ecosystemDescriptor(appUrl(publicEnv.PUBLIC_SITE_URL)).version
    },
    gurubot: {
      configured: gurubotConfigured(),
      url: gurubotUrl(),
      role: 'match-analyst'
    }
  });
};
