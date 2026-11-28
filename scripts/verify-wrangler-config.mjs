import { readFileSync } from 'node:fs';

const root = new URL('..', import.meta.url);
const read = (name) => readFileSync(new URL(name, root), 'utf8');
const fail = (message) => {
  console.error(`wrangler config mismatch: ${message}`);
  process.exit(1);
};

const toml = read('wrangler.toml');
const jsoncSource = read('wrangler.worker.jsonc');
const pages = read('wrangler.pages.toml');
const jsonc = JSON.parse(jsoncSource.replace(/^\s*\/\/.*$/gm, ''));

const tomlString = (key) => toml.match(new RegExp(`^${key}\\s*=\\s*"([^"]+)"`, 'm'))?.[1];
const tomlArray = (key) => {
  const block = toml.match(new RegExp(`^${key}\\s*=\\s*\\[([\\s\\S]*?)\\]`, 'm'))?.[1];
  if (!block) return [];
  return [...block.matchAll(/"([^"]+)"/g)].map((match) => match[1]);
};

if (tomlString('name') !== 'cavebettor-app') fail(`wrangler.toml name is ${tomlString('name')}, expected cavebettor-app`);
if (jsonc.name !== tomlString('name')) fail(`Worker alias name ${jsonc.name} differs from ${tomlString('name')}`);
if (jsonc.main !== tomlString('main')) fail('Worker main differs between wrangler.toml and wrangler.worker.jsonc');
if (jsonc.compatibility_date !== tomlString('compatibility_date')) fail('compatibility_date differs between Worker configs');
if (jsonc.assets.directory !== tomlString('directory')) fail('assets.directory differs between Worker configs');
if (jsonc.assets.binding !== tomlString('binding')) fail('assets.binding differs between Worker configs');
if (jsonc.assets.not_found_handling !== tomlString('not_found_handling')) fail('assets.not_found_handling differs between Worker configs');

const tomlRoutes = tomlArray('run_worker_first').sort();
const jsoncRoutes = [...jsonc.assets.run_worker_first].sort();
if (JSON.stringify(tomlRoutes) !== JSON.stringify(jsoncRoutes)) {
  fail('assets.run_worker_first differs between wrangler.toml and wrangler.worker.jsonc');
}

if (tomlString('bucket_name') !== jsonc.r2_buckets?.[0]?.bucket_name) fail('R2 bucket differs between Worker configs');
if (tomlString('pattern') !== jsonc.routes?.[0]?.pattern) fail('custom-domain route differs between Worker configs');

if (!/^name\s*=\s*"cavebettor"/m.test(pages)) fail('wrangler.pages.toml must target the legacy cavebettor Pages project');
if (!/^pages_build_output_dir\s*=\s*"\.svelte-kit\/cloudflare"/m.test(pages)) fail('legacy Pages output directory is missing');

console.log(`wrangler config consistent: ${tomlRoutes.length} Worker-first routes, Worker ${tomlString('name')}, Pages cavebettor`);
