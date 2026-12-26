// Exercise the retired routes and the retained Support purge without a Cloudflare account.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import worker from '../inbox/worker.js';

const inaccessible = new Proxy({}, {
  get(_env, binding) { assert.fail(`retired route accessed binding ${String(binding)}`); },
});
const route = (method, path, body) =>
  worker.fetch(new Request(`https://inbox.test${path}`, { method, body }), inaccessible);

for (const body of ['{"install":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"}', 'not JSON', undefined]) {
  const response = await route('POST', '/v1/support/invite/check', body);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.deepEqual(await response.json(), { invited: false });
}

for (const [method, path] of [
  ['POST', '/v1/support/chat/completions'],
  ['GET', '/v1/support/chat/completions'],
  ['POST', '/v1/support/invite/claim'],
  ['POST', '/v1/support'],
  ['PATCH', '/v1/support/1'],
  ['PUT', '/v1/support/recording/1'],
  ['GET', '/v1/issues'],
]) {
  assert.equal((await route(method, path)).status, 404, `${method} ${path} is retired`);
}

const box = mkdtempSync(join(tmpdir(), 'tess-support-retention-'));
try {
  const db = join(box, 'inbox.sqlite');
  const sql = (statement) => execFileSync('sqlite3', ['-batch', '-json', db, statement], { encoding: 'utf8' }).trim();
  const rows = (statement) => JSON.parse(sql(statement) || '[]');
  sql(readFileSync(new URL('../inbox/schema.sql', import.meta.url), 'utf8'));
  const at = (days) => Date.now() - days * 86_400_000;
  sql(`INSERT INTO support_reports (at, priority, areas, kind, title, issue, recording, image) VALUES
    (${at(31)}, 'P2', '', 'bug', 'expired', NULL, NULL, NULL),
    (${at(15)}, 'P2', '', 'bug', 'old capture', NULL, 'old.mov', 'old.png'),
    (${at(1)}, 'P2', '', 'bug', 'filed', 'example issue', 'filed.mov', 'filed.png'),
    (${at(1)}, 'P2', '', 'bug', 'fresh', NULL, 'fresh.mov', 'fresh.png');`);
  const deleted = [];
  await worker.scheduled({}, {
    DB: {
      prepare(statement) {
        return {
          bind(cutoff) {
            assert.ok(Number.isFinite(cutoff));
            const bound = statement.replace('?', String(cutoff));
            return { run: async () => sql(bound), all: async () => ({ results: rows(bound) }) };
          },
        };
      },
    },
    SUPPORT: { delete: async (key) => { deleted.push(key); } },
  });
  assert.deepEqual(deleted.sort(), ['filed.mov', 'filed.png', 'old.mov', 'old.png']);
  assert.deepEqual(rows('SELECT title, recording, image FROM support_reports ORDER BY id'), [
    { title: 'old capture', recording: null, image: null },
    { title: 'filed', recording: null, image: null },
    { title: 'fresh', recording: 'fresh.mov', image: 'fresh.png' },
  ]);
} finally {
  rmSync(box, { recursive: true, force: true });
}

console.log('Retired Support routes use no bindings, and stored data still expires on schedule.');
