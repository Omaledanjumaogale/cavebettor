import { wireCounts } from '#lib/server/feed';
import { env as privateEnv } from '$env/dynamic/private';
import { ECOSYSTEM, hubUrl } from '#lib/ecosystem';

import type { LayoutServerLoad } from './$types';

/**
 * Shell counts — deliberately user-free.
 *
 * Every interactive board is server-rendered and cached at the edge keyed on
 * the URL, so the layout response must not carry account data (it would be
 * served to the next visitor of the same URL). The viewer chip hydrates from
 * /api/me on the client instead.
 */
export const load: LayoutServerLoad = async () => {
  const counts = await wireCounts().catch(() => ({ fixtures: 0, live: 0, upcoming: 0, competitions: 0, sports: 0, updatedAt: null }));

  return {
    counts: {
      live: counts.live,
      upcoming: counts.upcoming,
      fixtures: counts.fixtures,
      competitions: counts.competitions,
      sports: counts.sports,
      updatedAt: counts.updatedAt
    },
    // The shell needs the hub link and the app id; both are public.
    ecosystem: {
      appId: ECOSYSTEM.id,
      hubUrl: hubUrl(privateEnv.EWIN_SITE_URL),
      sso: Boolean(privateEnv.EWIN_CONVEX_SITE_URL || process.env.EWIN_CONVEX_SITE_URL),
      descriptor: '/.well-known/ewin-app.json'
    }
  };
};
