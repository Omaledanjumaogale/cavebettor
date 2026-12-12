import { redirect } from '@sveltejs/kit';
import { getFixtures } from '#lib/engine/fixtures';
import { getPrediction } from '#lib/engine/predictions';
import { cardOf } from '#lib/snapshot';
import type { PageServerLoad } from './$types';

// The simulated engine slate lives HERE and only here. It exists so the
// model/UX can be exercised end to end without real fixtures; it must
// never render on a user surface, feed an API, or train the models.
export const load: PageServerLoad = async ({ locals }) => {
  if (!locals.user || locals.user.role !== 'super_admin') redirect(303, '/auth/admin?next=/admin/simulated');

  const all = getFixtures();
  // Price a bounded slice only: a full-slate getPrediction loop is exactly
  // the pattern that breaches the Workers CPU allowance (1102) on cold
  // isolates. Counts stay over the whole slate; rows show the first 80.
  const rows = all.slice(0, 80).map((fixture) => ({ fixture, prediction: cardOf(getPrediction(fixture)) }));
  const byStatus = (status: string) => rows.filter((r) => r.fixture.status === status);
  const countStatus = (status: string) => all.filter((f) => f.status === status).length;

  return {
    counts: {
      total: all.length,
      live: countStatus('live') + countStatus('halftime'),
      scheduled: countStatus('scheduled'),
      finished: countStatus('finished')
    },
    live: [...byStatus('live'), ...byStatus('halftime')],
    upcoming: byStatus('scheduled'),
    finished: byStatus('finished')
  };
};
