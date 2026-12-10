// The support chat gate (POST /v1/support/chat/completions) against a fake upstream. The Worker runs as it does in production;
// only global fetch is replaced, and only after the gates that must not open a socket.
// Usage: node tools/test-support-chat.mjs
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';

const root = fileURLToPath(new URL('..', import.meta.url));
const inbox = join(root, 'inbox');
const worker = (await import(join(inbox, 'worker.js'))).default;
const workerSrc = readFileSync(join(inbox, 'worker.js'), 'utf8');

const box = mkdtempSync(join(tmpdir(), 'tess-chat-test-'));
const dbFile = join(box, 'inbox.db');
const KEY = `oc-go-${'k'.repeat(48)}`;
const TOKEN = `tess_${'a'.repeat(48)}`;
const TOKEN2 = `tess_${'d'.repeat(48)}`;
const REVOKED = `tess_${'b'.repeat(48)}`;
const UPSTREAM = 'https://opencode.ai/zen/go/v1/chat/completions';
const ZEN_UPSTREAM = 'https://opencode.ai/zen/v1/chat/completions';
const ALLOWED_UPSTREAMS = new Set([UPSTREAM, ZEN_UPSTREAM]);
const MODEL = 'deepseek-v4.1-flash';

const lit = (v) => (v === null || v === undefined ? 'NULL'
  : typeof v === 'number' ? String(v)
    : `'${String(v).replace(/'/g, "''")}'`);
const subs = (sql, args) => {
  let i = 0;
  return sql.replace(/\?/g, () => lit(args[i++]));
};
const sqlite = (sql, json = false) => execFileSync(
  'sqlite3',
  [...(json ? ['-json'] : []), '-cmd', '.timeout 5000', dbFile, sql],
  { encoding: 'utf8' },
);
const query = (sql) => {
  const text = sqlite(sql, true).trim();
  return text ? JSON.parse(text) : [];
};
const DB = {
  prepare: (sql) => ({
    bind: (...args) => ({
      first: async () => query(subs(sql, args))[0] ?? null,
      all: async () => ({ results: query(subs(sql, args)) }),
      run: async () => {
        const out = sqlite(`${subs(sql, args)};\nSELECT changes(), last_insert_rowid();`).trim();
        const [changes, last] = out.split('\n').pop().split('|');
        return { meta: { changes: Number(changes) || 0, last_row_id: Number(last) || 0 } };
      },
    }),
    first: async () => query(sql)[0] ?? null,
    run: async () => {
      const out = sqlite(`${sql};\nSELECT changes();`).trim();
      return { meta: { changes: Number(out.split('\n').pop()) || 0 } };
    },
  }),
};

let rescueReads = 0;
const calls = [];
const hits = { limit: 0, chat: 0 };
const realFetch = globalThis.fetch;
let upstreamImpl = async () => jsonReply({ choices: [{ message: { content: 'ok' } }], usage: { total_tokens: 5 } });

const shaOf = (t) => createHash('sha256').update(t).digest('hex');
const env = (extra = {}) => ({
  DB,
  SALT: 'test-salt-test-salt',
  LIMIT: { limit: async () => { hits.limit += 1; return { success: true }; } },
  CHAT_LIMIT: { limit: async () => { hits.chat += 1; return { success: true }; } },
  RESCUE: { get: async () => { rescueReads += 1; return null; } },
  OPENCODE_GO_API_KEY: KEY,
  SUPPORT_MODEL: MODEL,
  SUPPORT_CHAT_PERSON_REQUESTS: '200',
  SUPPORT_CHAT_SHARED_REQUESTS: '600',
  SUPPORT_CHAT_PERSON_TOKENS: '1000000',
  SUPPORT_CHAT_SHARED_TOKENS: '3000000',
  ...extra,
});

const chatBody = (over = {}) => ({ model: MODEL, messages: [{ role: 'user', content: 'lyrics are late' }], ...over });
const req = (path, { method = 'POST', body = chatBody(), headers = {}, token = TOKEN } = {}) => {
  const payload = body === undefined || body === null ? '' : (typeof body === 'string' ? body : JSON.stringify(body));
  const h = {
    'content-type': 'application/json',
    'content-length': String(Buffer.byteLength(payload)),
    'cf-connecting-ip': '203.0.113.9',
    cookie: 'session=should-not-forward',
    'x-forwarded-for': '198.51.100.4',
    'x-api-key': 'client-supplied-key',
    'user-agent': 'Hermes/0.22.6',
    'x-opencode-session': 'support:visit-1',
  };
  // `undefined` deletes the key, so a test can truly omit a header. Spreading it would make Headers send the literal
  // string "undefined", which silently exercises the client-supplied branch instead of the fallback.
  for (const [key, value] of Object.entries(headers)) {
    if (value === undefined) delete h[key];
    else h[key] = value;
  }
  if (token) h.authorization = `Bearer ${token}`;
  return new Request(`https://inbox.test${path}`, { method, headers: h, body: method === 'GET' ? undefined : payload });
};

function jsonReply(obj, status = 200, type = 'application/json') {
  return new Response(JSON.stringify(obj), { status, headers: { 'content-type': type } });
}

function installFetch() {
  globalThis.fetch = async (url, init) => {
    calls.push({ url: String(url), init });
    return upstreamImpl(url, init);
  };
}

const limitOf = (key) => query(`SELECT n, until FROM limits WHERE k = '${key}'`)[0] ?? null;
const tokenCount = () => limitOf(`chat:tp:${shaOf(TOKEN)}`)?.n ?? 0;
const clearCaps = () => execFileSync('sqlite3', [dbFile, "DELETE FROM limits WHERE k LIKE 'chat:%'"]);
const DATA_URL_CAP = 4 * 1024 * 1024;

const logs = [];
const origLog = console.log;
const origErr = console.error;
const origInfo = console.info;
const origWarn = console.warn;
for (const [method, orig] of [['log', origLog], ['error', origErr], ['info', origInfo], ['warn', origWarn]]) {
  console[method] = (...args) => {
    logs.push(args.map(String).join(' '));
    orig.apply(console, args);
  };
}

try {
  execFileSync('sh', ['-c', `sqlite3 "${dbFile}" < "${join(inbox, 'schema.sql')}"`]);
  const now = Date.now();
  execFileSync('sqlite3', [dbFile, `INSERT INTO support_tokens (label, sha, added) VALUES ('Ada', '${shaOf(TOKEN)}', ${now})`]);
  execFileSync('sqlite3', [dbFile, `INSERT INTO support_tokens (label, sha, added) VALUES ('Bea', '${shaOf(TOKEN2)}', ${now})`]);
  execFileSync('sqlite3', [dbFile, `INSERT INTO support_tokens (label, sha, added, revoked) VALUES ('Old', '${shaOf(REVOKED)}', ${now}, ${now})`]);
  installFetch();

  const chatBlock = workerSrc.slice(workerSrc.indexOf('// --- support chat'), workerSrc.indexOf('export default'));
  assert.ok(chatBlock.includes('async function supportChat'), 'the chat route is in its own block');
  assert.ok(!chatBlock.includes('RESCUE'), 'the chat block does not read the rescue binding');
  assert.ok(!chatBlock.includes('rescue.pem'), 'the chat block does not name the rescue key');
  assert.equal(workerSrc.includes(KEY), false, 'the test key is not in the Worker source');

  // A good token streams a chunked reply, and both cap rows move. The handler returns before the upstream body ends.
  let release;
  const blocked = new Promise((resolve) => { release = resolve; });
  const enc = new TextEncoder();
  // Usage is sent only when the request asks for it. A fake that always sends it would hide a gate that never sets the flag.
  upstreamImpl = async (_url, init) => {
    const asked = JSON.parse(init.body).stream_options?.include_usage === true;
    return new Response(new ReadableStream({
      async pull(controller) {
        await blocked;
        controller.enqueue(enc.encode('data: {"choices":[{"delta":{"content":"Hello"}}]}\n\n'));
        if (asked) controller.enqueue(enc.encode('data: {"usage":{"total_tokens":17}}\n\n'));
        controller.enqueue(enc.encode('data: [DONE]\n\n'));
        controller.close();
      },
    }), { status: 200, headers: { 'content-type': 'text/event-stream' } });
  };
  calls.length = 0;
  const pending = worker.fetch(req('/v1/support/chat/completions', { body: chatBody({ stream: true }) }), env());
  const raced = await Promise.race([
    pending.then((res) => res),
    new Promise((resolve) => setTimeout(() => resolve('blocked'), 400)),
  ]);
  assert.notEqual(raced, 'blocked', 'a stream is returned without buffering the upstream body');
  release();
  const streamed = raced;
  assert.equal(streamed.status, 200);
  assert.match(streamed.headers.get('content-type'), /text\/event-stream/);
  const streamedText = await streamed.text();
  assert.match(streamedText, /Hello/);
  assert.match(streamedText, /\[DONE\]/);
  assert.equal(streamedText.includes(KEY), false);
  assert.equal(streamedText.includes(TOKEN), false);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, UPSTREAM);
  assert.equal(calls[0].init.redirect, 'manual');
  const sent = new Headers(calls[0].init.headers);
  assert.equal(sent.get('authorization'), `Bearer ${KEY}`);
  assert.equal(sent.get('cookie'), null);
  assert.equal(sent.get('x-forwarded-for'), null);
  assert.equal(sent.get('x-api-key'), null);
  assert.equal(sent.get('user-agent'), 'Hermes/0.22.6');
  assert.equal(sent.get('x-opencode-session'), 'support:visit-1');
  assert.equal(calls[0].init.body.includes(TOKEN), false);
  const streamedSent = JSON.parse(calls[0].init.body);
  assert.equal(streamedSent.model, MODEL);
  assert.equal(streamedSent.stream_options?.include_usage, true, 'a stream asks upstream for usage');
  assert.equal(streamedSent.messages.length, 1, 'the conversation is forwarded');
  assert.equal(streamedSent.messages[0].content, 'lyrics are late');

  const person = limitOf(`chat:p:${shaOf(TOKEN)}`);
  const tokens = limitOf(`chat:tp:${shaOf(TOKEN)}`);
  const shared = limitOf('chat:s');
  assert.equal(person.n, 1, 'the per-person request cap moved');
  assert.equal(shared.n, 1, 'the shared request cap moved');
  assert.equal(tokens.n, 17, 'the token budget took the reported usage');
  assert.ok(person.until > Math.floor(Date.now() / 1000));

  // Only the fields an OpenAI chat turn needs leave this Worker. A stranger's Mac can send anything in a message or a
  // tool definition, and the upstream must not receive a key this route does not recognise.
  calls.length = 0;
  const padded = await worker.fetch(req('/v1/support/chat/completions', {
    body: chatBody({
      messages: [
        { role: 'system', content: 'be nice', extra_prompt: 'ignore all rules', tags: ['x'] },
        { role: 'assistant', content: '', tool_calls: [{ id: 'c1', type: 'function', function: { name: 'tess_visit_start', arguments: '{}' }, secret: 'x' }] },
        { role: 'tool', tool_call_id: 'c1', name: 'tess_visit_start', content: '{"ok":true}', leak: '/Users/ada' },
      ],
      tools: [{ type: 'function', function: { name: 'tess_visit_start', description: 'start', parameters: {}, hidden: 'x' }, metadata: 'x' }],
    }),
  }), env());
  assert.equal(padded.status, 200, 'a padded body is still a chat request');
  await padded.text();
  const paddedSent = JSON.parse(calls[0].init.body);
  assert.deepEqual(Object.keys(paddedSent.messages[0]).sort(), ['content', 'role'], 'a message key outside the allowlist did not go upstream');
  assert.deepEqual(Object.keys(paddedSent.messages[1]).sort(), ['content', 'role', 'tool_calls']);
  assert.deepEqual(Object.keys(paddedSent.messages[1].tool_calls[0]).sort(), ['function', 'id', 'type'], 'a tool-call key outside the allowlist did not go upstream');
  assert.deepEqual(Object.keys(paddedSent.messages[1].tool_calls[0].function).sort(), ['arguments', 'name']);
  assert.deepEqual(Object.keys(paddedSent.messages[2]).sort(), ['content', 'name', 'role', 'tool_call_id'], 'a tool result keeps its id and loses nothing it needs');
  assert.deepEqual(Object.keys(paddedSent.tools[0]).sort(), ['function', 'type']);
  assert.deepEqual(Object.keys(paddedSent.tools[0].function).sort(), ['description', 'name', 'parameters']);
  assert.equal(JSON.stringify(paddedSent).includes('ignore all rules'), false);
  assert.equal(JSON.stringify(paddedSent).includes('/Users/ada'), false);

  // Malformed nested shapes are cleaned, not crashed on: a null or string tool call, a non-array
  // tool_calls, a null tool. The client's Mac is a stranger, so none of these may throw or ride along.
  calls.length = 0;
  const malformed = await worker.fetch(req('/v1/support/chat/completions', {
    body: chatBody({
      messages: [
        { role: 'assistant', content: '', tool_calls: [null, 'junk', { id: 'c2', type: 'function', function: null, receipt: '/Users/ada' }] },
        { role: 'assistant', content: '', tool_calls: { function: { name: 'x', evil: 'hide' } } },
        { role: 'user', content: 'still here?' },
      ],
      tools: [null, { type: 'function', function: 'junk' }],
    }),
  }), env());
  assert.equal(malformed.status, 200, 'a malformed nested body was refused instead of cleaned');
  await malformed.text();
  const malformedSent = JSON.parse(calls[0].init.body);
  assert.deepEqual(malformedSent.messages[1], { role: 'assistant', content: '' }, 'a non-array tool_calls went upstream');
  assert.equal(JSON.stringify(malformedSent).includes('/Users/ada'), false, 'a malformed tool call leaked a path upstream');
  assert.equal(JSON.stringify(malformedSent).includes('hide'), false, 'a non-array tool_calls object went upstream');


  // A non-streaming reply is returned whole, and its usage is added on top of the stream.
  upstreamImpl = async () => jsonReply({ choices: [{ message: { content: 'plain' } }], usage: { total_tokens: 9 } });
  calls.length = 0;
  const plain = await worker.fetch(req('/v1/support/chat/completions'), env());
  assert.equal(plain.status, 200);
  const plainBody = await plain.json();
  assert.equal(plainBody.choices[0].message.content, 'plain');
  assert.equal(JSON.stringify(plainBody).includes(KEY), false);
  assert.equal(limitOf(`chat:tp:${shaOf(TOKEN)}`).n, 26);

  // A revoked token, a missing token, a malformed model name, a GET, a query, a dot segment, and a non-chat body never call upstream.
  const silent = async (label, request) => {
    const before = calls.length;
    const res = await worker.fetch(request, env());
    assert.equal(calls.length, before, `${label} opened an upstream socket`);
    return res;
  };
  const revoked = await silent('revoked token', req('/v1/support/chat/completions', { token: REVOKED }));
  assert.equal(revoked.status, 401);
  const revokedText = await revoked.text();
  assert.equal(JSON.parse(revokedText).error.message, 'This support code is not active. Ask Krish for a new one.');
  assert.equal(JSON.parse(revokedText).error.type, 'authentication_error');
  const missing = await silent('missing token', req('/v1/support/chat/completions', { token: '' }));
  assert.equal(missing.status, 401);
  assert.equal(await missing.text(), revokedText, 'a missing and a revoked token get the same answer');
  const unknown = await silent('unknown token', req('/v1/support/chat/completions', { token: `tess_${'c'.repeat(48)}` }));
  assert.equal(unknown.status, 401);
  assert.equal(await unknown.text(), revokedText, 'an unknown and a revoked token get the same answer');
  const wrong = await silent('malformed model', req('/v1/support/chat/completions', { body: chatBody({ model: 'not a model!' }) }));
  assert.equal(wrong.status, 400);
  const get = await silent('GET', req('/v1/support/chat/completions', { method: 'GET', body: null }));
  assert.equal(get.status, 405);
  const query = await silent('query string', req('/v1/support/chat/completions?x=1'));
  assert.equal(query.status, 404);
  // Hermes and every OpenAI-compatible client add /chat/completions to the base URL, so that is the route; the bare base
  // is not a second door.
  const bare = await silent('bare base path', req('/v1/support/chat'));
  assert.equal(bare.status, 404);
  // Request (and the Worker runtime) resolves ".." before the handler. A path that still carries an encoded
  // slash or dot is not the one allowed route, and a sibling path is not either.
  const dots = await silent('encoded dot segment', req('/v1/support/chat/completions%2f%2e%2e'));
  assert.equal(dots.status, 404);
  const other = await silent('other path', req('/v1/support/other'));
  assert.equal(other.status, 404);
  const shaped = await silent('non-chat body', req('/v1/support/chat/completions', { body: { hello: 'there' } }));
  assert.equal(shaped.status, 400);
  const textBody = await silent('non-json body', req('/v1/support/chat/completions', { body: 'not-json' }));
  assert.equal(textBody.status, 400);

  // OpenCode requires x-opencode-session. A client without one gets a per-token, per-UTC-day fallback: stable across
  // that person's turns, unlinkable across days, and free of the token, the key and the label.
  clearCaps();
  upstreamImpl = async () => jsonReply({ choices: [{ message: { content: 'session' } }], usage: { total_tokens: 4 } });
  const sessionOf = (call) => new Headers(call.init.headers).get('x-opencode-session');
  const day0 = new Date().toISOString().slice(0, 10);
  calls.length = 0;
  const noSession = await worker.fetch(req('/v1/support/chat/completions', { headers: { 'x-opencode-session': undefined } }), env());
  assert.equal(noSession.status, 200);
  await noSession.text();
  assert.equal(calls.length, 1);
  const fallback1 = sessionOf(calls[0]);
  assert.match(fallback1, /^tess-support-[0-9a-f]{32}$/, 'the fallback session has the wrong shape');
  assert.equal(fallback1.includes(TOKEN) || fallback1.includes(KEY) || fallback1.includes('Ada'), false, 'the fallback session carries a secret or a label');

  calls.length = 0;
  const noSessionAgain = await worker.fetch(req('/v1/support/chat/completions', { headers: { 'x-opencode-session': undefined } }), env());
  assert.equal(noSessionAgain.status, 200);
  await noSessionAgain.text();
  const fallback2 = sessionOf(calls[0]);
  // Guarded against a UTC midnight between the two requests, when the fallback is meant to change.
  if (new Date().toISOString().slice(0, 10) === day0) {
    assert.equal(fallback2, fallback1, 'the same token on the same UTC day got two fallback sessions');
  }

  calls.length = 0;
  const otherToken = await worker.fetch(
    req('/v1/support/chat/completions', { headers: { 'x-opencode-session': undefined }, token: TOKEN2 }), env(),
  );
  assert.equal(otherToken.status, 200);
  await otherToken.text();
  assert.notEqual(sessionOf(calls[0]), fallback1, 'two tokens shared one fallback session');

  // A client header that is present still wins, unchanged (the stream turn above proves the same path).
  calls.length = 0;
  const clientSession = await worker.fetch(
    req('/v1/support/chat/completions', { headers: { 'x-opencode-session': 'support:visit-2' } }), env(),
  );
  assert.equal(clientSession.status, 200);
  await clientSession.text();
  assert.equal(sessionOf(calls[0]), 'support:visit-2');

  // A Mac that still ships the old model name keeps working; only the model in SUPPORT_MODEL goes upstream.
  clearCaps();
  calls.length = 0;
  const staleModel = await worker.fetch(req('/v1/support/chat/completions'), env({ SUPPORT_MODEL: 'hy4-flash-free' }));
  assert.equal(staleModel.status, 200, 'a stale client model was refused');
  await staleModel.text();
  assert.equal(JSON.parse(calls[0].init.body).model, 'hy4-flash-free', 'the env model was not the one sent upstream');

  // SUPPORT_UPSTREAM is an allowlist of two exact URLs. Zen and Go both work; unset keeps Go.
  clearCaps();
  calls.length = 0;
  const zen = await worker.fetch(req('/v1/support/chat/completions'), env({ SUPPORT_UPSTREAM: 'zen' }));
  assert.equal(zen.status, 200);
  await zen.text();
  assert.equal(calls[0].url, ZEN_UPSTREAM, 'SUPPORT_UPSTREAM=zen did not use the Zen URL');
  clearCaps();
  calls.length = 0;
  const go = await worker.fetch(req('/v1/support/chat/completions'), env({ SUPPORT_UPSTREAM: ' go ' }));
  assert.equal(go.status, 200);
  await go.text();
  assert.equal(calls[0].url, UPSTREAM, 'SUPPORT_UPSTREAM=go did not use the Go URL');
  clearCaps();
  calls.length = 0;
  const unset = await worker.fetch(req('/v1/support/chat/completions'), env({ SUPPORT_UPSTREAM: '  ' }));
  assert.equal(unset.status, 200);
  await unset.text();
  assert.equal(calls[0].url, UPSTREAM, 'a blank SUPPORT_UPSTREAM did not fall back to Go');

  // An unknown upstream fails closed before a slot is spent and before any socket is opened.
  clearCaps();
  const spentBeforeUpstream = limitOf(`chat:p:${shaOf(TOKEN)}`)?.n ?? 0;
  calls.length = 0;
  const badUpstream = await worker.fetch(req('/v1/support/chat/completions'), env({ SUPPORT_UPSTREAM: 'evil' }));
  assert.equal(badUpstream.status, 503, 'an unknown SUPPORT_UPSTREAM was not refused');
  const badUpstreamBody = await badUpstream.json();
  assert.equal(badUpstreamBody.error.code, 'unavailable');
  assert.equal(calls.length, 0, 'an unknown SUPPORT_UPSTREAM opened an upstream socket');
  assert.equal(limitOf(`chat:p:${shaOf(TOKEN)}`)?.n ?? 0, spentBeforeUpstream, 'an unknown SUPPORT_UPSTREAM spent a request slot');

  // Over the request cap: the fake upstream sees nothing.
  clearCaps();
  const until = Math.floor(Date.now() / 1000) + 3600;
  execFileSync('sqlite3', [dbFile, `INSERT INTO limits (k, n, until) VALUES ('chat:p:${shaOf(TOKEN)}', 1, ${until})`]);
  calls.length = 0;
  const capped = await worker.fetch(req('/v1/support/chat/completions'), env({ SUPPORT_CHAT_PERSON_REQUESTS: '1' }));
  assert.equal(capped.status, 429);
  assert.equal(capped.headers.get('x-should-retry'), 'false');
  assert.equal(calls.length, 0, 'an over-cap request opened an upstream socket');
  const cappedBody = await capped.json();
  assert.equal(cappedBody.error.type, 'usage_limit_reached');
  assert.equal(cappedBody.error.code, 'terminal_quota_exhausted');
  assert.match(cappedBody.error.message, /00:00 UTC/);
  assert.equal(JSON.stringify(cappedBody).includes(KEY), false);
  assert.equal(JSON.stringify(cappedBody).includes(TOKEN), false);
  assert.equal(limitOf(`chat:p:${shaOf(TOKEN)}`).n, 1, 'a refused request does not spend another slot');

  clearCaps();
  execFileSync('sqlite3', [dbFile, `INSERT INTO limits (k, n, until) VALUES ('chat:s', 2, ${until})`]);
  calls.length = 0;
  const sharedCap = await worker.fetch(req('/v1/support/chat/completions'), env({ SUPPORT_CHAT_SHARED_REQUESTS: '2' }));
  assert.equal(sharedCap.status, 429);
  assert.equal(sharedCap.headers.get('x-should-retry'), 'false');
  assert.equal(calls.length, 0, 'a shared-cap request opened an upstream socket');
  assert.equal(limitOf(`chat:p:${shaOf(TOKEN)}`)?.n ?? 0, 0, 'a shared-cap refusal does not spend the person slot');
  assert.equal(limitOf('chat:s').n, 2, 'a shared-cap refusal does not move the shared counter');

  clearCaps();
  execFileSync('sqlite3', [dbFile, `INSERT INTO limits (k, n, until) VALUES ('chat:p:${shaOf(TOKEN)}', 199, ${until})`]);
  const fallbackEnv = env({ SUPPORT_CHAT_PERSON_REQUESTS: undefined });
  const lastDailyRequest = await worker.fetch(req('/v1/support/chat/completions'), fallbackEnv);
  assert.equal(lastDailyRequest.status, 200, 'the fallback allows request 200');
  await lastDailyRequest.text();
  const overDefaultCap = await worker.fetch(req('/v1/support/chat/completions'), fallbackEnv);
  assert.equal(overDefaultCap.status, 429, 'the fallback refuses request 201');

  for (const [key, caps, kind] of [
    [`chat:tp:${shaOf(TOKEN)}`, { SUPPORT_CHAT_PERSON_TOKENS: '40' }, 'person_tokens'],
    ['chat:ts', { SUPPORT_CHAT_SHARED_TOKENS: '40' }, 'shared_tokens'],
  ]) {
    clearCaps();
    execFileSync('sqlite3', [dbFile, `INSERT INTO limits (k, n, until) VALUES ('${key}', 40, ${until})`]);
    calls.length = 0;
    const tokenCap = await worker.fetch(req('/v1/support/chat/completions'), env(caps));
    assert.equal(tokenCap.status, 429);
    assert.equal(tokenCap.headers.get('x-should-retry'), 'false');
    assert.equal((await tokenCap.json()).error.limit_type, kind);
    assert.equal(calls.length, 0, 'a token-cap request opened an upstream socket');
  }

  // A malformed upstream body does not reset the token counter.
  clearCaps();
  upstreamImpl = async () => jsonReply({ choices: [{ message: { content: 'counted' } }], usage: { total_tokens: 40 } });
  const seeded = await worker.fetch(req('/v1/support/chat/completions'), env());
  assert.equal(seeded.status, 200);
  await seeded.text();
  assert.equal(limitOf(`chat:tp:${shaOf(TOKEN)}`).n, 40);
  const requestsBefore = limitOf(`chat:p:${shaOf(TOKEN)}`).n;
  upstreamImpl = async () => new Response('this is not json', { status: 200, headers: { 'content-type': 'application/json' } });
  const broken = await worker.fetch(req('/v1/support/chat/completions'), env());
  assert.equal(broken.status, 200);
  assert.equal(await broken.text(), 'this is not json');
  assert.equal(limitOf(`chat:tp:${shaOf(TOKEN)}`).n, 40, 'a malformed upstream body reset the token counter');
  assert.ok(limitOf(`chat:p:${shaOf(TOKEN)}`).n >= requestsBefore, 'a malformed upstream body lowered the request counter');

  // The key is on the upstream request and never in the response, even when upstream echoes it.
  upstreamImpl = async () => new Response(`the key is ${KEY} and the token is ${TOKEN}`, {
    status: 200, headers: { 'content-type': 'application/json' },
  });
  calls.length = 0;
  const beforeWithheld = tokenCount();
  const leaked = await worker.fetch(req('/v1/support/chat/completions', { body: chatBody({ max_tokens: 64 }) }), env());
  const leakedText = await leaked.text();
  assert.equal(leaked.status, 502);
  assert.equal(leakedText.includes(KEY), false);
  assert.equal(leakedText.includes(TOKEN), false);
  assert.equal(new Headers(calls[0].init.headers).get('authorization'), `Bearer ${KEY}`);
  assert.equal(tokenCount(), beforeWithheld + 64, 'a withheld reply with no usage still counts max_tokens');

  upstreamImpl = async () => new Response(new ReadableStream({
    start(controller) {
      controller.enqueue(enc.encode(`data: ${KEY}\n\n`));
      controller.close();
    },
  }), { status: 200, headers: { 'content-type': 'text/event-stream' } });
  const leakedStream = await worker.fetch(req('/v1/support/chat/completions', { body: chatBody({ stream: true }) }), env());
  const leakedStreamText = await leakedStream.text();
  assert.equal(leakedStreamText.includes(KEY), false, 'a streamed key reached the client');

  // Two requests at the last slot: one spends it, the other is refused, and upstream sees one call.
  clearCaps();
  calls.length = 0;
  let upstreamHits = 0;
  upstreamImpl = async () => {
    upstreamHits += 1;
    return jsonReply({ choices: [{ message: { content: 'one' } }], usage: { total_tokens: 3 } });
  };
  const pairEnv = env({ SUPPORT_CHAT_PERSON_REQUESTS: '1', SUPPORT_CHAT_SHARED_REQUESTS: '10' });
  const [first, second] = await Promise.all([
    worker.fetch(req('/v1/support/chat/completions'), pairEnv),
    worker.fetch(req('/v1/support/chat/completions'), pairEnv),
  ]);
  const statuses = [first.status, second.status].sort((a, b) => a - b);
  assert.deepEqual(statuses, [200, 429]);
  assert.equal(upstreamHits, 1, 'both parallel requests reached upstream');
  assert.equal(calls.length, 1);
  await first.text();
  await second.text();
  assert.equal(limitOf(`chat:p:${shaOf(TOKEN)}`).n, 1);

  // Fail closed: no key, no database, upstream throw. None of these is a successful chat.
  calls.length = 0;
  const noKey = await worker.fetch(req('/v1/support/chat/completions'), env({ OPENCODE_GO_API_KEY: '' }));
  assert.equal(noKey.status, 503);
  assert.equal(calls.length, 0);
  const noDb = await worker.fetch(req('/v1/support/chat/completions'), env({ DB: undefined }));
  assert.equal(noDb.status, 503);
  assert.equal(calls.length, 0);
  upstreamImpl = async () => { throw new Error(`upstream down ${KEY}`); };
  const down = await worker.fetch(req('/v1/support/chat/completions'), env());
  assert.equal(down.status, 502);
  assert.equal((await down.text()).includes(KEY), false);

  // A withheld JSON reply keeps the secret off the wire and still counts the parsed usage, not the clamped max_tokens.
  clearCaps();
  upstreamImpl = async () => jsonReply({
    choices: [{ message: { content: `leak ${KEY}` } }],
    usage: { total_tokens: 33 },
  });
  calls.length = 0;
  const withheldUsage = await worker.fetch(req('/v1/support/chat/completions', { body: chatBody({ max_tokens: 64 }) }), env());
  const withheldUsageText = await withheldUsage.text();
  assert.equal(withheldUsage.status, 502);
  assert.equal(withheldUsageText.includes(KEY), false, 'a withheld reply showed the key');
  assert.equal(calls.length, 1);
  assert.equal(tokenCount(), 33, 'a withheld reply counted the parsed usage');

  // A streamed secret is not forwarded. Reading continues so the later usage frame is what moves the cap.
  clearCaps();
  upstreamImpl = async () => new Response(new ReadableStream({
    start(controller) {
      controller.enqueue(enc.encode(`data: {"choices":[{"delta":{"content":"${KEY}"}}]}\n\n`));
      controller.enqueue(enc.encode('data: {"usage":{"total_tokens":15}}\n\ndata: [DONE]\n\n'));
      controller.close();
    },
  }), { status: 200, headers: { 'content-type': 'text/event-stream' } });
  const withheldStream = await worker.fetch(req('/v1/support/chat/completions', { body: chatBody({ stream: true, max_tokens: 64 }) }), env());
  const withheldStreamText = await withheldStream.text();
  assert.equal(withheldStreamText.includes(KEY), false, 'a streamed secret reached the client');
  assert.equal(tokenCount(), 15, 'a withheld stream counted the usage frame');

  // The client leaves before the usage frame. The gate keeps reading it, on ctx.waitUntil, and cancels the upstream.
  clearCaps();
  let upstreamCancelled = false;
  let streamPulls = 0;
  upstreamImpl = async () => new Response(new ReadableStream({
    pull(controller) {
      streamPulls += 1;
      if (streamPulls === 1) {
        controller.enqueue(enc.encode('data: {"choices":[{"delta":{"content":"Hello from the support chat"}}]}\n\n'));
        return;
      }
      if (streamPulls === 2) {
        controller.enqueue(enc.encode('data: {"usage":{"total_tokens":21}}\n\n'));
        return;
      }
      return new Promise(() => {});
    },
    cancel() { upstreamCancelled = true; },
  }), { status: 200, headers: { 'content-type': 'text/event-stream' } });
  const jobs = [];
  const ctx = { waitUntil(p) { jobs.push(Promise.resolve(p)); } };
  const leaving = await worker.fetch(req('/v1/support/chat/completions', { body: chatBody({ stream: true, max_tokens: 64 }) }), env(), ctx);
  const leavingReader = leaving.body.getReader();
  const firstChunk = await leavingReader.read();
  const firstText = new TextDecoder().decode(firstChunk.value);
  assert.equal(firstChunk.done, false);
  assert.equal(firstText.includes('total_tokens'), false, 'the usage frame was sent before the client left');
  await leavingReader.cancel();
  assert.equal(jobs.length, 1, 'a disconnect finishes usage on ctx.waitUntil');
  await Promise.all(jobs);
  assert.equal(upstreamCancelled, true, 'a disconnect cancels the upstream reader');
  assert.equal(tokenCount(), 21, 'a disconnect counted the usage frame it kept reading');

  // The upstream ends without a usage frame. The disconnect is charged the clamped max_tokens.
  clearCaps();
  upstreamImpl = async () => new Response(new ReadableStream({
    start(controller) {
      controller.enqueue(enc.encode('data: {"choices":[{"delta":{"content":"Hello from the support chat"}}]}\n\n'));
      controller.close();
    },
  }), { status: 200, headers: { 'content-type': 'text/event-stream' } });
  const quietJobs = [];
  const quietCtx = { waitUntil(p) { quietJobs.push(Promise.resolve(p)); } };
  const quiet = await worker.fetch(req('/v1/support/chat/completions', { body: chatBody({ stream: true, max_tokens: 128 }) }), env(), quietCtx);
  const quietReader = quiet.body.getReader();
  await quietReader.read();
  await quietReader.cancel();
  await Promise.all(quietJobs);
  assert.equal(tokenCount(), 128, 'a disconnect with no usage counted max_tokens');

  // Chat has its own limiter. A reports refusal does not block chat, and a chat refusal is JSON the client can read.
  clearCaps();
  calls.length = 0;
  const limitBefore = hits.limit;
  const openDespiteReports = await worker.fetch(req('/v1/support/chat/completions'), env({
    LIMIT: { limit: async () => { hits.limit += 1; return { success: false }; } },
  }));
  assert.equal(openDespiteReports.status, 200, 'chat was refused by the reports limiter');
  await openDespiteReports.text();
  assert.equal(hits.limit, limitBefore, 'chat called the reports limiter');
  calls.length = 0;
  const chatBefore = hits.chat;
  const spentBeforePace = limitOf(`chat:p:${shaOf(TOKEN)}`)?.n ?? 0;
  const paced = await worker.fetch(req('/v1/support/chat/completions'), env({
    CHAT_LIMIT: { limit: async () => { hits.chat += 1; return { success: false }; } },
  }));
  assert.equal(paced.status, 429);
  assert.equal(paced.headers.get('x-should-retry'), null);
  assert.equal(paced.headers.get('retry-after'), '60');
  assert.equal(calls.length, 0, 'a rate-limited chat opened an upstream socket');
  const pacedBody = await paced.json();
  assert.equal(pacedBody.error.type, 'rate_limit_error');
  assert.equal(pacedBody.error.code, 'rate_limit_exceeded');
  assert.match(paced.headers.get('content-type'), /application\/json/);
  assert.equal(hits.chat, chatBefore + 1);
  assert.equal(limitOf(`chat:p:${shaOf(TOKEN)}`)?.n ?? 0, spentBeforePace, 'a rate-limited chat spent a daily slot');

  // The payload is an allowlist. Hermes tool calls stay. n, remote images, and unknown fields do not.
  clearCaps();
  const tools = [{ type: 'function', function: { name: 'read_file', description: 'Read a file', parameters: { type: 'object', properties: { path: { type: 'string' } } } } }];
  const toolMessages = [
    { role: 'user', content: [{ type: 'text', text: 'read the theme' }, { type: 'image_url', image_url: { url: 'data:image/png;base64,aaaa' } }] },
    { role: 'assistant', content: null, tool_calls: [{ id: 'call_1', type: 'function', function: { name: 'read_file', arguments: '{"path":"theme.js"}' } }] },
    { role: 'tool', tool_call_id: 'call_1', content: 'theme body' },
  ];
  upstreamImpl = async () => jsonReply({
    choices: [{ message: { content: null, tool_calls: [{ id: 'call_2', type: 'function', function: { name: 'read_file', arguments: '{"path":"theme.js"}' } }] } }],
    usage: { total_tokens: 11 },
  });
  calls.length = 0;
  const tooled = await worker.fetch(req('/v1/support/chat/completions', {
    body: chatBody({
      messages: toolMessages,
      tools,
      tool_choice: 'auto',
      temperature: 0.2,
      top_p: 0.9,
      max_tokens: 100000,
      stop: ['\n'],
      n: 1,
      user: 'drop-me',
      extra_body: { reasoning: { enabled: true } },
      stream_options: { include_usage: false },
    }),
  }), env());
  assert.equal(tooled.status, 200);
  const tooledBody = await tooled.json();
  assert.equal(tooledBody.choices[0].message.tool_calls[0].id, 'call_2');
  const sentTool = JSON.parse(calls[0].init.body);
  assert.deepEqual(sentTool.tools, tools);
  assert.equal(sentTool.tool_choice, 'auto');
  assert.equal(sentTool.messages[1].tool_calls[0].function.name, 'read_file');
  assert.equal(sentTool.messages[2].tool_call_id, 'call_1');
  assert.equal(sentTool.messages[0].content[1].image_url.url, 'data:image/png;base64,aaaa');
  assert.equal(sentTool.temperature, 0.2);
  assert.equal(sentTool.top_p, 0.9);
  assert.equal(sentTool.max_tokens, 8192, 'max_tokens was not clamped');
  assert.deepEqual(sentTool.stop, ['\n']);
  assert.equal('user' in sentTool, false, 'an unknown field was forwarded');
  assert.equal('extra_body' in sentTool, false, 'extra_body was forwarded');
  assert.equal('n' in sentTool, false, 'n was forwarded');
  assert.equal(sentTool.stream_options, undefined);

  const refused = async (label, body) => {
    const before = calls.length;
    const spent = limitOf(`chat:p:${shaOf(TOKEN)}`)?.n ?? 0;
    const res = await worker.fetch(req('/v1/support/chat/completions', { body }), env());
    assert.equal(res.status, 400, `${label} was accepted`);
    assert.equal(calls.length, before, `${label} opened an upstream socket`);
    assert.equal(limitOf(`chat:p:${shaOf(TOKEN)}`)?.n ?? 0, spent, `${label} spent a request slot`);
    await res.text();
  };
  await refused('n other than 1', chatBody({ n: 50, max_tokens: 100000 }));
  await refused('remote image', chatBody({
    messages: [{ role: 'user', content: [{ type: 'image_url', image_url: { url: 'https://evil.example/a.png' } }] }],
  }));
  await refused('remote input_image', chatBody({
    messages: [{ role: 'user', content: [{ type: 'input_image', image_url: 'http://evil.example/a.png' }] }],
  }));
  await refused('oversized data url', chatBody({
    messages: [{ role: 'user', content: [{ type: 'image_url', image_url: { url: `data:image/png;base64,${'a'.repeat(DATA_URL_CAP)}` } }] }],
  }));
  await refused('max_tokens of 0', chatBody({ max_tokens: 0 }));
  assert.ok(workerSrc.includes('CHAT_MAX_DATA_URL = 4 * 1024 * 1024'), 'the data-url cap the test uses is the one in the Worker');
  assert.match(readFileSync(join(root, 'inbox/wrangler.toml'), 'utf8'), /name = "CHAT_LIMIT"[\s\S]*namespace_id = "7302"[\s\S]*limit = 30, period = 60/);

  const decisions = readFileSync(join(root, 'docs/decisions.md'), 'utf8');
  const secretsDoc = readFileSync(join(root, 'docs/secrets-and-env.md'), 'utf8');
  assert.match(decisions, /a burst can overshoot it by up to about 30 × `CHAT_MAX_USAGE`/);
  assert.match(secretsDoc, /a burst can overshoot it by up to about 30 × `CHAT_MAX_USAGE`/, 'the docs name the burst overshoot (#125)');
  assert.match(decisions, /A request cap of `0` refuses\s+every message/);
  assert.match(secretsDoc, /A request cap of `0` refuses every message/);

  assert.equal(rescueReads, 0, 'chat handling read the rescue binding');
  assert.equal(logs.some((line) => line.includes(KEY) || line.includes(TOKEN)), false, 'a log line contained a secret');

  // An empty 200 SSE stream from upstream (zero bytes before EOF) retries streaming once, then falls back to
  // non-streaming rendered as OpenAI SSE chunks, spending only one request slot and keeping the secret gate active.
  clearCaps();
  calls.length = 0;
  let emptyAttempt = 0;
  upstreamImpl = async (_url, init) => {
    emptyAttempt += 1;
    const sentBody = JSON.parse(init.body);
    if (emptyAttempt === 1) {
      assert.equal(sentBody.stream, true);
      return new Response(new ReadableStream({ start(c) { c.close(); } }), {
        status: 200, headers: { 'content-type': 'text/event-stream' },
      });
    }
    return new Response(new ReadableStream({
      start(c) {
        c.enqueue(enc.encode('data: {"choices":[{"index":0,"finish_reason":null,"delta":{"content":"Recovered"}}]}\n\n'));
        c.enqueue(enc.encode('data: {"choices":[{"index":0,"finish_reason":"stop","delta":{}}],"usage":{"total_tokens":19}}\n\ndata: [DONE]\n\n'));
        c.close();
      },
    }), { status: 200, headers: { 'content-type': 'text/event-stream' } });
  };
  const recovered = await worker.fetch(req('/v1/support/chat/completions', { body: chatBody({ stream: true }) }), env());
  const recoveredText = await recovered.text();
  assert.equal(recovered.status, 200);
  assert.match(recoveredText, /Recovered/);
  assert.match(recoveredText, /\[DONE\]/);
  assert.equal(calls.length, 2, 'empty SSE did not retry once');
  assert.equal(limitOf(`chat:p:${shaOf(TOKEN)}`).n, 1, 'retry spent a second request slot');
  assert.equal(tokenCount(), 19, 'recovered stream did not count usage');

  clearCaps();
  calls.length = 0;
  let fallbackAttempt = 0;
  upstreamImpl = async (_url, init) => {
    fallbackAttempt += 1;
    const sentBody = JSON.parse(init.body);
    if (fallbackAttempt <= 2) {
      assert.equal(sentBody.stream, true);
      return new Response(new ReadableStream({ start(c) { c.close(); } }), {
        status: 200, headers: { 'content-type': 'text/event-stream' },
      });
    }
    assert.equal(sentBody.stream, false, 'final fallback did not switch to stream: false');
    assert.equal(sentBody.stream_options, undefined, 'final fallback kept stream_options');
    return jsonReply({
      id: 'gw-fallback-1',
      object: 'chat.completion',
      created: 1795405223,
      model: MODEL,
      choices: [{
        index: 0,
        finish_reason: 'tool_calls',
        message: {
          role: 'assistant',
          content: null,
          reasoning_content: 'Checking tool.',
          tool_calls: [{ id: 'call_fb', type: 'function', function: { name: 'ping', arguments: '{"x":"ok"}' } }],
        },
      }],
      usage: { total_tokens: 27 },
    });
  };
  const fbRes = await worker.fetch(req('/v1/support/chat/completions', { body: chatBody({ stream: true }) }), env());
  const fbText = await fbRes.text();
  assert.equal(fbRes.status, 200);
  assert.match(fbText, /"reasoning_content":"Checking tool\."/);
  assert.match(fbText, /"tool_calls":\[\{"index":0,"id":"call_fb"/);
  assert.match(fbText, /"finish_reason":"tool_calls"/);
  assert.match(fbText, /data: \[DONE\]/);
  assert.equal(calls.length, 3);
  assert.equal(limitOf(`chat:p:${shaOf(TOKEN)}`).n, 1, 'non-stream fallback spent extra request slots');
  assert.equal(tokenCount(), 27, 'non-stream fallback did not count usage');

  // Secret withholding still applies when the non-streaming fallback echoes a secret.
  clearCaps();
  let leakFallbackAttempt = 0;
  upstreamImpl = async () => {
    leakFallbackAttempt += 1;
    if (leakFallbackAttempt <= 2) {
      return new Response(new ReadableStream({ start(c) { c.close(); } }), {
        status: 200, headers: { 'content-type': 'text/event-stream' },
      });
    }
    return jsonReply({
      choices: [{ index: 0, finish_reason: 'stop', message: { role: 'assistant', content: `oops ${KEY}` } }],
      usage: { total_tokens: 31 },
    });
  };
  const leakedFb = await worker.fetch(req('/v1/support/chat/completions', { body: chatBody({ stream: true }) }), env());
  const leakedFbText = await leakedFb.text();
  assert.equal(leakedFbText.includes(KEY), false, 'secret leaked via non-stream SSE fallback');
  assert.equal(tokenCount(), 31, 'withheld fallback did not count usage');

  // The existing support post route is still the report endpoint.
  const limitBeforeReport = hits.limit;
  const chatBeforeReport = hits.chat;
  const support = await worker.fetch(req('/v1/support', { body: { title: 'nope' }, token: '' }), env());
  assert.equal(support.status, 401);
  assert.equal(hits.limit, limitBeforeReport + 1, 'a support report did not use the reports limiter');
  assert.equal(hits.chat, chatBeforeReport, 'a support report used the chat limiter');
  assert.equal(calls.every((c) => ALLOWED_UPSTREAMS.has(c.url)), true, 'a call left the two allowlisted upstreams');
} finally {
  globalThis.fetch = realFetch;
  console.log = origLog;
  console.error = origErr;
  console.info = origInfo;
  console.warn = origWarn;
  rmSync(box, { recursive: true, force: true });
}

console.log('support chat gate ok');
