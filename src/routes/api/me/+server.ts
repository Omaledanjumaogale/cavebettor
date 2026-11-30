import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { SUBSCRIPTION_PLANS } from '#lib/data/catalog';
import { readSubscription } from '#lib/server/subscriptions';

export const prerender = false;

/**
 * The signed-in viewer, for the app shell.
 *
 * Layout server data must stay user-free so board responses can be shared in
 * the edge cache (the adapter's transparent response cache keys on the URL
 * only). The shell therefore hydrates the viewer chip from here instead of
 * embedding account data in every page response.
 */
export const GET: RequestHandler = async ({ locals }) => {
  const user = locals.user;
  if (!user) {
    return json({ signedIn: false, viewer: null }, { headers: { 'cache-control': 'private, no-store' } });
  }
  const isOwner = user.role === 'super_admin';
  const plan = isOwner
    ? (SUBSCRIPTION_PLANS.find((p) => p.id === 'owner') ?? SUBSCRIPTION_PLANS[1])
    : SUBSCRIPTION_PLANS[1];
  const subscription = await readSubscription(user.email).catch(() => null);
  const viewer = {
    signedIn: true,
    id: user.email.toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 16),
    name: user.name,
    email: user.email,
    avatar: user.avatar,
    role: user.role,
    provider: user.provider,
    workspace: 'Lagos Value Desk',
    planName: subscription?.planName ?? plan.name,
    planId: subscription?.planId ?? plan.id,
    planPriceNgn: subscription?.priceNgn ?? plan.priceNgn,
    planInterval: subscription?.interval ?? plan.interval,
    planExpiresAt: subscription?.expiresAt ?? null,
    isSuperAdmin: isOwner
  };
  return json({ signedIn: true, viewer }, { headers: { 'cache-control': 'private, no-store' } });
};
