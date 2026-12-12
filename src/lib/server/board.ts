/**
 * Board bundle reader.
 *
 * The 6-hourly CI build computes every playable fixture's frozen pre-match
 * prediction in Node (no CPU ceiling) and uploads kickoff-ordered chunks to
 * R2 (`boards/manifest.json` + `boards/chunk-NNN.json`). Board pages read one
 * chunk instead of parsing the whole feed and pricing fixtures inside a
 * Workers invocation — that per-request compute was what breached the free
 * plan's CPU allowance and produced the intermittent 500s.
 *
 * Everything here degrades gracefully: an absent or stale bundle falls back
 * to on-demand prediction (`getPredictionSummary`), which stays correct and
 * just costs more CPU.
 */
import { readCache } from '#lib/server/cache';
import { registerLeague, registerTeam } from '#lib/data/registry';
import type { Fixture, League, Team } from '#lib/types';
import type { PredictionSummary } from '#lib/engine/predictions';

export interface BoardRow {
  fixture: Fixture;
  prediction: PredictionSummary;
}

interface BoardChunk {
  rows: BoardRow[];
  teams: Record<string, Team>;
  leagues: Record<string, League>;
}

interface BoardManifest {
  generatedAt: string;
  pageSize: number;
  ids: string[];
  days: string[];
  /** Fixtures with >=1 value bet at bundle-build time (value-board filter). */
  valueIds?: string[];
}

/** Rows per chunk, from the manifest (older bundles were published at 100). */
function chunkSizeOf(manifest: BoardManifest): number {
  return manifest.pageSize && manifest.pageSize > 0 ? manifest.pageSize : 100;
}

const MEMO_MS = 5 * 60_000;
let manifestMemo: { at: number; manifest: BoardManifest } | null = null;
const chunkMemo = new Map<number, { at: number; chunk: BoardChunk }>();

function fresh(at: number): boolean {
  return Date.now() - at < MEMO_MS;
}

/** Is the bundle usable? False when no CI build has uploaded it yet. */
export async function boardBundleReady(): Promise<BoardManifest | null> {
  if (manifestMemo && fresh(manifestMemo.at)) return manifestMemo.manifest;
  try {
    const hit = await readCache<BoardManifest>('boards/manifest', true);
    const manifest = hit?.value ?? null;
    if (manifest?.ids?.length) {
      manifestMemo = { at: Date.now(), manifest };
      return manifest;
    }
  } catch {
    /* no data plane — caller falls back to on-demand compute */
  }
  return null;
}

async function readChunk(index: number): Promise<BoardChunk | null> {
  const memo = chunkMemo.get(index);
  if (memo && fresh(memo.at)) return memo.chunk;
  try {
    const hit = await readCache<BoardChunk>(`boards/chunk-${String(index).padStart(3, '0')}`, true);
    const chunk = hit?.value ?? null;
    if (chunk?.rows) {
      chunkMemo.set(index, { at: Date.now(), chunk });
      // Register the chunk's team/league dictionary so resolvers
      // (homeTeam/fixtureLeague) see real names without the feed.
      for (const team of Object.values(chunk.teams ?? {})) registerTeam(team);
      for (const league of Object.values(chunk.leagues ?? {})) registerLeague(league);
      return chunk;
    }
  } catch {
    /* fall through */
  }
  return null;
}

/** The manifest's kickoff-ordered day list, for the board's day chips. */
export function boardDays(): string[] {
  return manifestMemo?.manifest.days ?? [];
}

/**
 * Ids carrying at least one value bet in the current bundle, or null when
 * the bundle (or its value index) is unavailable. Lets the value-board
 * filter run without pricing every fixture inside the request.
 */
export async function boardValueIds(): Promise<Set<string> | null> {
  const manifest = await boardBundleReady();
  if (!manifest?.valueIds) return null;
  return new Set(manifest.valueIds);
}

/**
 * Rows for one slice of the default board (kickoff order, no filters).
 * Returns null when the bundle cannot serve it and the caller must compute.
 */
export async function readBoardSlice(page: number, pageSize: number): Promise<{ rows: BoardRow[]; total: number } | null> {
  const manifest = await boardBundleReady();
  if (!manifest) return null;
  const start = (page - 1) * pageSize;
  const end = start + pageSize;
  if (start >= manifest.ids.length) return { rows: [], total: manifest.ids.length };

  const size = chunkSizeOf(manifest);
  const firstChunk = Math.floor(start / size);
  // Collect the (usually single) chunk(s) that cover the slice.
  const chunkIndexes = new Set<number>();
  for (let i = start; i < end && i < manifest.ids.length; i += 1) {
    chunkIndexes.add(Math.floor(i / size));
  }
  const rows: BoardRow[] = [];
  for (const index of [...chunkIndexes].sort((a, b) => a - b)) {
    const chunk = await readChunk(index);
    if (!chunk) return null;
    // Attach the chunk's exact team/league records to every row. The stored
    // rows carry ids only; without this the payload reaching the browser
    // cannot resolve names after hydration and the fixture universe renders
    // identifier placeholders ("Football 1751") even though the server had
    // the real names.
    for (const row of chunk.rows) {
      const fixture = row.fixture;
      if (!fixture.homeTeam) fixture.homeTeam = chunk.teams[fixture.homeId];
      if (!fixture.awayTeam) fixture.awayTeam = chunk.teams[fixture.awayId];
      if (!fixture.league) fixture.league = chunk.leagues[fixture.leagueId];
      rows.push(row);
    }
  }
  // Align with the requested slice.
  const base = firstChunk * size;
  const slice = rows.slice(start - base, end - base);
  return { rows: slice, total: manifest.ids.length };
}

/**
 * Precomputed predictions for the given fixture ids, in one or two chunk
 * reads. Missing ids are simply absent from the map.
 */
export async function readBoardPredictions(ids: string[]): Promise<Map<string, PredictionSummary>> {
  const out = new Map<string, PredictionSummary>();
  if (!ids.length) return out;
  const manifest = await boardBundleReady();
  if (!manifest) return out;
  const size = chunkSizeOf(manifest);
  const position = new Map(manifest.ids.map((id, i) => [id, i]));
  const chunkIndexes = new Set<number>();
  for (const id of ids) {
    const at = position.get(id);
    if (at !== undefined) chunkIndexes.add(Math.floor(at / size));
  }
  for (const index of [...chunkIndexes].sort((a, b) => a - b)) {
    const chunk = await readChunk(index);
    if (!chunk) continue;
    for (const row of chunk.rows) out.set(row.fixture.id, row.prediction);
  }
  return out;
}

/**
 * One bundle row with its team/league records attached, plus same-chunk
 * rows from the same competition (the detail page's "related" strip).
 * This is the fast path for the fixture-analysis page: one chunk read
 * instead of parsing the whole feed on a cold isolate — the parse plus
 * six on-demand predictions was what pushed full-analysis opens over the
 * Workers CPU budget and into the 503 error page.
 */
export async function readBoardFixture(
  fixtureId: string
): Promise<{ row: BoardRow; related: BoardRow[] } | null> {
  const manifest = await boardBundleReady();
  if (!manifest) return null;
  const size = chunkSizeOf(manifest);
  const at = manifest.ids.indexOf(fixtureId);
  if (at < 0) return null;
  const chunkIndex = Math.floor(at / size);
  const chunk = await readChunk(chunkIndex);
  if (!chunk) return null;

  const attach = (row: BoardRow): BoardRow => {
    const fixture = row.fixture;
    if (!fixture.homeTeam) fixture.homeTeam = chunk.teams[fixture.homeId];
    if (!fixture.awayTeam) fixture.awayTeam = chunk.teams[fixture.awayId];
    if (!fixture.league) fixture.league = chunk.leagues[fixture.leagueId];
    return row;
  };

  const row = chunk.rows.find((candidate) => candidate.fixture.id === fixtureId);
  if (!row) return null;
  const related = chunk.rows
    .filter((candidate) => candidate.fixture.leagueId === row.fixture.leagueId && candidate.fixture.id !== fixtureId)
    .map(attach);
  // Chunks are small now (25 rows): top the related strip up from the next
  // chunk so the detail page keeps its same-competition neighbours.
  if (related.length < 5 && (chunkIndex + 1) * size < manifest.ids.length) {
    const next = await readChunk(chunkIndex + 1);
    if (next) {
      for (const candidate of next.rows) {
        if (related.length >= 5) break;
        if (candidate.fixture.leagueId === row.fixture.leagueId && candidate.fixture.id !== fixtureId) {
          related.push(attach(candidate));
        }
      }
    }
  }
  return { row: attach(row), related: related.slice(0, 5) };
}

/** One precomputed prediction, or null when the bundle lacks the fixture. */
export async function readBoardPrediction(fixtureId: string): Promise<PredictionSummary | null> {
  const map = await readBoardPredictions([fixtureId]);
  return map.get(fixtureId) ?? null;
}
