/** Vitest stub for SvelteKit kit3 `$app/env/public`.
 *
 * Values snapshot process.env at import time; tests/setup.ts clears live
 * provider/convex keys so suites stay hermetic (no network, no spend).
 */

export const PUBLIC_CONVEX_URL: string | undefined = process.env.PUBLIC_CONVEX_URL;
export const PUBLIC_SITE_URL: string | undefined = process.env.PUBLIC_SITE_URL;
