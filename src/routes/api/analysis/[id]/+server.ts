import { error, json } from '@sveltejs/kit';
import { getFixture } from '#lib/engine/fixtures';
import { mergedFixtures } from '#lib/server/feed';
import { getPrediction } from '#lib/engine/predictions';
import { generateAnalysis } from '#lib/server/llm';
import { readBoardFixture } from '#lib/server/board';
import type { RequestHandler } from './$types';

export const prerender = false;

export const GET: RequestHandler = async ({ params }) => {
  // Resolve the fixture the same cheap way the detail page does: one bundle
  // chunk when the fixture is playable, the merged feed only as fallback.
  // Provider fixtures are not in the local engine catalogue, so the bundle
  // (real collected fixtures with exact names) is the primary source.
  const bundled = await readBoardFixture(params.id).catch(() => null);
  let fixture = bundled?.row.fixture ?? getFixture(params.id);
  if (!fixture) {
    const wire = await mergedFixtures();
    fixture = wire.fixtures.find((row) => row.id === params.id);
  }
  if (!fixture || fixture.source === 'engine') throw error(404, 'Fixture not found');
  try {
    const analysis = await generateAnalysis(fixture, getPrediction(fixture));
    return json(analysis);
  } catch {
    // The analyst panel must never take the page down with it: a provider
    // outage degrades to the deterministic template analysis, which
    // generateAnalysis already builds internally — rebuild it here rather
    // than surfacing a 500 to the reader.
    const { deterministicAnalysis } = await import('#lib/server/llm');
    return json(deterministicAnalysis(fixture, getPrediction(fixture)), {
      headers: { 'cache-control': 'public, max-age=300, stale-while-revalidate=600' }
    });
  }
};
