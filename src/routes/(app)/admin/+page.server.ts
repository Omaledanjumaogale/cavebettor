import { redirect } from '@sveltejs/kit';
import { DATA_SOURCES, MODELS } from '#lib/data/catalog';
import { getMetrics, getScrapeJobs, getTrainingRuns } from '#lib/engine/analytics';
import { convexAdminOverview, syncLiveData } from '#lib/server/live';
import { readLearning, refreshLearning } from '#lib/server/learning';
import { readSettlements } from '#lib/server/feed';
import { FINISHED_TTL_MS, SETTLEMENT_TTL_MS } from '#lib/server/lifecycle';
import { providerConfigured } from '#lib/server/auth';
import { listAccounts } from '#lib/server/accounts';
import { env as privateEnv } from '$env/dynamic/private';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ locals }) => {
  if (!locals.user || locals.user.role !== 'super_admin') redirect(303, '/auth/admin?next=/admin');
  const overview: any = await convexAdminOverview();
  // The control plane can be paused or over quota. Accounts live in R2, so the
  // console still shows the real directory instead of an empty table.
  const directory = overview ? [] : await listAccounts().catch(() => []);
  const metrics = getMetrics();
  // The learning loop is part of the console: settled results, the calibration
  // table and how much the model has corrected itself.
  const learning = (await readLearning().catch(() => null)) ?? null;
  // The interface keeps a result for a day; the archive keeps the graded
  // markets for retraining. This is what proves the purge is lossless.
  const settlements = await readSettlements().catch(() => []);
  const graded = settlements.flatMap((record) => record.picks ?? []);
  const archive = {
    records: settlements.length,
    graded: graded.length,
    wins: graded.filter((pick) => pick.won).length,
    hitRate: graded.length ? graded.filter((pick) => pick.won).length / graded.length : null,
    oldest: settlements.at(-1)?.finishedAt ?? null,
    newest: settlements[0]?.finishedAt ?? null,
    retentionHours: FINISHED_TTL_MS / 3_600_000,
    archiveDays: Math.round(SETTLEMENT_TTL_MS / 86_400_000)
  };
  // Account truth comes from Convex only. When the sync secret or the
  // deployment is unavailable the console says so rather than inventing rows.
  const subscriptionsByUser = new Map<string, any>((overview?.subscriptions ?? []).map((s: any) => [s.userId, s]));
  const cloudUsers = (overview?.users ?? []).map((u: any) => {
    const subscription = subscriptionsByUser.get(u.id);
    return {
      name: u.name,
      email: u.email,
      plan: u.role === 'super_admin' ? 'Owner' : (subscription?.planName ?? 'Free'),
      status: u.role === 'super_admin' ? 'active' : (subscription?.status ?? 'free'),
      workspace: u.workspace ?? 'CaveBettor',
      joined: new Date(u.createdAt).toISOString().slice(0, 10),
      lastSeen: u.lastSeenAt ?? u.createdAt,
      apiCalls: null as number | null
    };
  });
  const users = cloudUsers.length
    ? cloudUsers
    : directory.map((account) => ({
        name: account.name,
        email: account.email,
        plan: account.plan === 'pro' ? 'Pro' : 'Free',
        status: 'active',
        workspace: 'CaveBettor',
        joined: (account.createdAt ?? '').slice(0, 10),
        lastSeen: account.lastLoginAt ?? account.createdAt,
        apiCalls: null as number | null
      }));
  const audit = (overview?.audit ?? []).map((entry: any) => ({
    actor: entry.actor,
    action: entry.action,
    detail: entry.detail,
    time: new Date(entry.createdAt).toISOString()
  }));
  const subscriptions: { userId: string; planName: string; status: string; priceNgn: number; startedAt: number; renewsAt: number }[] = overview?.subscriptions ?? [];
  const activeSubs = subscriptions.filter((s) => s.status === 'active');
  // Paying seats per month, rebuilt from the dates the ledger actually keeps:
  // a subscription counts from the moment it started for as long as it renews.
  // Churn needs cancel history the table does not retain, so it is not graphed.
  const now = new Date();
  const revenue = Array.from({ length: 6 }, (_, index) => {
    const monthStart = Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - (5 - index), 1);
    const monthEnd = index === 5 ? Date.now() : Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - (4 - index), 1);
    const paying = activeSubs.filter((s) => s.startedAt < monthEnd && s.renewsAt > monthStart);
    return {
      month: new Date(monthStart).toLocaleString('en-NG', { month: 'short', timeZone: 'UTC' }),
      mrr: paying.reduce((total, s) => total + s.priceNgn, 0) * 100,
      subscribers: paying.length
    };
  });
  // With a ledger, net adds is the change in paying seats. Without one, it is
  // the change in the account directory itself — real either way.
  const thisMonth = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)).toISOString().slice(0, 7);
  const lastMonth = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1)).toISOString().slice(0, 7);
  const netAdds = overview
    ? (revenue.at(-1)?.subscribers ?? 0) - (revenue.at(-2)?.subscribers ?? 0)
    : directory.filter((account) => (account.createdAt ?? '').slice(0, 7) === thisMonth).length -
      directory.filter((account) => (account.createdAt ?? '').slice(0, 7) === lastMonth).length;
  const site = privateEnv.PUBLIC_SITE_URL || process.env.PUBLIC_SITE_URL || 'https://cavebettor.ewinproject.org';
  const integrations = [
    { id: 'google', label: 'Google OAuth', detail: 'OpenID · email · profile', status: providerConfigured('google') ? 'Configured' : 'Missing keys', callback: `${site}/auth/google/callback` },
    { id: 'github', label: 'GitHub OAuth', detail: 'read:user · user:email', status: providerConfigured('github') ? 'Configured' : 'Missing keys', callback: `${site}/auth/github/callback` },
    { id: 'ewin', label: 'E-WIN Hub SSO', detail: 'Single-use signed ticket', status: privateEnv.EWIN_CONVEX_SITE_URL ? 'Configured' : 'Missing keys', callback: `${site}/auth/ewin/callback` },
    { id: 'agnes', label: 'Agnes AI', detail: privateEnv.AGNES_MODEL || 'agnes-3.0-flash', status: privateEnv.AGNES_AI_KEY ? 'Live' : 'Missing key', callback: null },
    { id: 'convex', label: 'Convex live sync', detail: 'Snapshots with local fallback', status: overview ? 'Live' : 'Fallback', callback: null },
    { id: 'resend', label: 'Resend email', detail: privateEnv.RESEND_FROM_EMAIL || 'Not configured', status: privateEnv.RESEND_API_KEY ? 'Configured' : 'Missing key', callback: null }
  ];
  return {
    adminUser: locals.user,
    learning:
      learning === null
        ? null
        : {
            settled: learning.settled,
            accuracy: learning.accuracy,
            generatedAt: learning.generatedAt,
            buckets: learning.buckets,
            sports: learning.sports,
            sample: learning.sample.slice(0, 6)
          },
    archive,
    integrations,
    live: overview,
    metrics,
    users,
    netAdds,
    revenue,
    audit,
    sources: DATA_SOURCES.map((s) => ({ id: s.id, name: s.name, status: s.status, coverage: s.coverage, reliability: s.reliability })),
    jobs: getScrapeJobs().slice(0, 8),
    runs: getTrainingRuns().slice(0, 5),
    models: MODELS.filter((m) => m.status === 'production').map((m) => ({ id: m.id, name: m.name, accuracy: m.accuracy, roi: m.roi, drift: m.drift }))
  };
};


export const actions: Actions = {
  learn: async ({ locals }) => {
    if (!locals.user || locals.user.role !== 'super_admin') return { ok: false, message: 'Owner access required.' };
    try {
      const report = await refreshLearning(true);
      return {
        ok: true,
        message: `Retrained calibration on all settled fixtures: ${report.settled} graded selections, ${(report.accuracy * 100).toFixed(1)}% hit rate.`
      };
    } catch (error) {
      return { ok: false, message: error instanceof Error ? error.message : 'Learning run failed.' };
    }
  },
  sync: async ({ locals }) => {
    if (!locals.user || locals.user.role !== 'super_admin') return { ok: false, message: 'Owner access required.' };
    try {
      const result = await syncLiveData();
      return { ok: true, message: `Synced ${result.fixtures} fixtures, ${result.predictions} predictions and ${result.valueSelections} value selections.` };
    } catch (error) {
      return { ok: false, message: error instanceof Error ? error.message : 'Sync failed.' };
    }
  }
};
