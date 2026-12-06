/**
 * Shared client session.
 *
 * The layout is deliberately user-free so edge-cached boards cannot leak one
 * viewer's account to another. The shell hydrates this store once from
 * /api/me and every client island reads the same reactive identity.
 */

export interface SessionViewer {
  signedIn: boolean;
  id?: string;
  name?: string;
  email?: string;
  avatar?: string;
  role?: string;
  provider?: string;
  workspace?: string;
  planName?: string;
  planId?: string;
  planPriceNgn?: number;
  planInterval?: string;
  planExpiresAt?: string | null;
  isSuperAdmin?: boolean;
}

export const session = $state<{
  loaded: boolean;
  signedIn: boolean;
  viewer: SessionViewer | null;
}>({ loaded: false, signedIn: false, viewer: null });

let inflight: Promise<void> | null = null;

export function hydrateSession(force = false): Promise<void> {
  if (session.loaded && !force) return Promise.resolve();
  if (inflight) return inflight;
  inflight = fetch('/api/me', { credentials: 'same-origin' })
    .then(async (response) => {
      if (!response.ok) throw new Error(`session ${response.status}`);
      const body = (await response.json()) as { signedIn?: boolean; viewer?: SessionViewer | null };
      session.signedIn = Boolean(body.signedIn && body.viewer);
      session.viewer = body.signedIn ? (body.viewer ?? null) : null;
      session.loaded = true;
    })
    .catch(() => {
      session.signedIn = false;
      session.viewer = null;
      session.loaded = true;
    })
    .finally(() => {
      inflight = null;
    });
  return inflight;
}
