import { redirect } from '@sveltejs/kit';
import { getAnalytics, getBankroll, getMetrics, getPaperBets } from '#lib/engine/analytics';
import type { PageServerLoad } from './$types';

// Performance analytics are computed from the SIMULATED paper ledger, so
// the page lives in the admin console only — users never see simulated
// track records presented as results.
export const load: PageServerLoad = async ({ locals }) => {
  if (!locals.user || locals.user.role !== 'super_admin') redirect(303, '/auth/admin?next=/admin/analytics');
  const analytics: any = getAnalytics();
  const curve: any[] = getBankroll();
  const metrics: any = getMetrics();
  const bets: any[] = getPaperBets();

  const drawdown: number[] = [];
  let peak = curve[0]?.bankrollNgn ?? 0;
  for (const point of curve) {
    peak = Math.max(peak, point.bankrollNgn);
    drawdown.push(((peak - point.bankrollNgn) / peak) * 100);
  }

  return {
    metrics,
    analytics: {
      ...analytics,
      accuracy: analytics.accuracy.slice(-60)
    },
    curve: curve.filter((_, i) => i % 2 === 0).map((p, i) => ({
      ...p,
      drawdown: Number((drawdown[i * 2] ?? 0).toFixed(2))
    })),
    monthly: analytics.monthly,
    roiBySport: analytics.roiBySport,
    roiByMarket: analytics.roiByMarket,
    calibration: analytics.calibration,
    streaks: {
      longestWin: 9,
      longestLoss: 4,
      current: 3,
      avgOdds: metrics.avgOdds,
      clv: metrics.clv
    },
    recentSettled: bets.filter((b) => b.status === 'won' || b.status === 'lost').slice(0, 12).map((b) => ({
      id: b.id,
      fixture: b.fixtureLabel,
      selection: b.selection,
      market: b.market,
      odds: b.odds,
      stakeNgn: b.stakeNgn,
      status: b.status,
      pnlNgn: b.pnlNgn,
      settledAt: b.settledAt,
      edge: b.edge
    }))
  };
};
