// Test health report reading and terminal sanitization in tools/reports.mjs.
// Usage: node tools/test-reports.mjs
import { execFileSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import assert from 'node:assert/strict';

const { d1Args } = await import(new URL('../tools/reports.mjs', import.meta.url).href);

const box = mkdtempSync(join(tmpdir(), 'tess-reports-test-'));

try {
  // 1. Live database unless TESS_D1_LOCAL names a local one; relative paths are refused.
  assert.deepEqual(d1Args('SELECT 1', {}), ['-y', 'wrangler@4', 'd1', 'execute', 'tess-inbox', '--remote', '--json', '--command', 'SELECT 1'],
    'no TESS_D1_LOCAL is the live inbox');
  const local = d1Args('SELECT 1', { TESS_D1_LOCAL: '/tmp/tess-d1' });
  assert.ok(local.includes('--local') && local.includes('/tmp/tess-d1') && !local.includes('--remote'), 'TESS_D1_LOCAL is local only');
  assert.throws(() => d1Args('SELECT 1', { TESS_D1_LOCAL: 'relative' }), /absolute/);

  // 2. Local sqlite stand-in for `npx wrangler d1 execute`: refuses --remote.
  const db = join(box, 'inbox.sqlite');
  const schema = fileURLToPath(new URL('../inbox/schema.sql', import.meta.url));
  execFileSync('sh', ['-c', 'sqlite3 "$1" < "$2"', 'sh', db, schema]);
  const bin = join(box, 'bin');
  mkdirSync(bin);
  const shim = join(bin, 'npx');
  writeFileSync(shim, `#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
const args = process.argv.slice(2);
if (!args.includes('--local') || args.includes('--remote')) {
  console.error('refusing a database that is not the local test copy');
  process.exit(2);
}
const sql = args[args.indexOf('--command') + 1];
const out = execFileSync('sqlite3', ['-json', process.env.TESS_TEST_SQLITE, sql], { encoding: 'utf8' }).trim();
const results = out ? JSON.parse(out) : [];
process.stdout.write(JSON.stringify([{ results, success: true }]));
`);
  chmodSync(shim, 0o755);
  const reportsPath = fileURLToPath(new URL('../tools/reports.mjs', import.meta.url));
  const env = { ...process.env, PATH: `${bin}:${process.env.PATH}`, TESS_D1_LOCAL: box, TESS_TEST_SQLITE: db };
  for (const k of ['CLOUDFLARE_API_TOKEN', 'CLOUDFLARE_ACCOUNT_ID', 'CF_API_TOKEN', 'CF_ACCOUNT_ID', 'CLOUDFLARE_API_KEY']) delete env[k];
  const reportsRun = (args) => {
    try {
      const stdout = execFileSync(process.execPath, [reportsPath, ...args], { env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
      return { status: 0, stdout, stderr: '' };
    } catch (err) {
      return { status: err.status ?? 1, stdout: String(err.stdout || ''), stderr: String(err.stderr || '') };
    }
  };
  const multiLine = 'first\r\nsecond\u2028third\u2029fourth\tend';
  const invisible = 'safe\u034f\ufe0f';
  execFileSync('sqlite3', [db, `INSERT INTO reports (at, install, kind, tess, status, body) VALUES
    (1, 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', 'problem', '${invisible}', '${multiLine}', 'line one
line two')`]);
  const healthList = reportsRun(['latest']);
  assert.equal(healthList.status, 0, healthList.stderr);
  assert.equal(healthList.stdout.trimEnd().split('\n').length, 1, 'one health report prints one line');
  assert.match(healthList.stdout, /tess safe .*first second third fourth end/);
  assert.match(reportsRun(['show', '1']).stdout, /line one\nline two/, 'the report body keeps line breaks');

  console.log('health report reader tests passed');
} finally {
  rmSync(box, { recursive: true, force: true });
}
