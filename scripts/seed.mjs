#!/usr/bin/env node
/**
 * Fill the Convex reference tables (sports, leagues, teams, model versions and
 * the data-source registry).
 *
 * This seeds labels only. Fixtures, predictions and odds come from the live
 * provider collector, and accounts come from real sign-up — there is no demo
 * workspace, demo user or synthetic ledger anywhere in this script.
 *
 * Usage:
 *   npx convex dev            # in one terminal
 *   node scripts/seed.mjs     # in another  (add --prune to rebuild the tables)
 */
import { execFileSync } from 'node:child_process';

const prune = process.argv.includes('--prune');
console.log(`CaveBettor → seeding Convex reference tables${prune ? ' (prune first)' : ''}…`);
try {
  execFileSync('npx', ['convex', 'run', 'seed:seedReference', JSON.stringify({ prune })], { stdio: 'inherit', shell: true });
  console.log('\nDone. Reference tables are up to date; live data is untouched.');
} catch {
  console.error('\nSeeding failed. Make sure Convex is initialised and the deployment is reachable:');
  console.error('  1. npm run convex:dev');
  console.error('  2. node scripts/seed.mjs');
  process.exit(1);
}
