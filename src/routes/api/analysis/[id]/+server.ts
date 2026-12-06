import { error, json } from '@sveltejs/kit';
import { getFixture } from '#lib/engine/fixtures';
import { mergedFixtures } from '#lib/server/feed';
import { getPrediction } from '#lib/engine/predictions';
import { generateAnalysis } from '#lib/server/llm';
import type { RequestHandler } from './$types';

export const prerender = false;

export const GET: RequestHandler = async ({ params }) => {
  // Provider fixtures are not in the local engine catalogue. Resolve them from
  // the same merged universe the detail page renders so the analyst works for
  // every real match, not only the simulated fallback slate.
  let fixture = getFixture(params.id);
  if (!fixture) {
    const wire = await mergedFixtures();
    fixture = wire.fixtures.find((row) => row.id === params.id);
  }
  if (!fixture) throw error(404, 'Fixture not found');
  const analysis = await generateAnalysis(fixture, getPrediction(fixture));
  return json(analysis);
};
