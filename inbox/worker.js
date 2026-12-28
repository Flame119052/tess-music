// Tess inbox: Macs send health reports here, and it serves the signed rescue order as one more mirror plus a public
// wake serial, so a Mac can notice a new order within a minute instead of waiting for its 6-hour check.
// Security model:
//  - Anyone can POST a report (a public installer can't hold a secret), so a report is only ever stored data: never
//    shown on a page, never run, never trusted. Strict size, shape and rate limits stop flooding.
//  - Nothing can be read back over the web. Reports are read only with the owner's Cloudflare login (tools/reports.mjs).
//  - The rescue order is written only with the owner's Cloudflare login, and Macs run it only if it carries the
//    offline rescue key's signature, so even someone who took over this Worker could not make a Mac run anything.
// Cost: everything here stays inside Cloudflare's free allowances even under a flood. Requests over the per-IP limit
// are refused by Cloudflare's rate limiter before any database work; past the daily total only one row is read per
// request; at most DAILY_CAP reports are stored a day (~6 rows written each), kept 30 days, 24 KB each at most.
import { cleanHealth } from '../shared/report-text.mjs';

const MAX_BODY = 32 * 1024;
const RECORDING_DAYS = 14;
const DAILY_CAP = 2000;
const KINDS = new Set(['heartbeat', 'problem', 'doctor', 'rescue', 'install']);
// The stored per-IP keys are useless without the salt: an unsalted SHA-256 of an IPv4 address is brute-forceable in
// minutes, so a Worker with no usable secret refuses reports instead of weakening that promise.
const MIN_SALT = 16;

// Cut by bytes, not characters: 24K characters of 4-byte characters is 96 KB in the database.
const utf8 = (s) => new TextEncoder().encode(s);
const cut = (s, n) => { const b = utf8(s); return b.length <= n ? s : new TextDecoder().decode(b.slice(0, n)); };
const shortHealth = (v, n) => (typeof v === 'string' ? cut(cleanHealth(v), n) : null);

// One statement, not a read and then a write: two requests that arrive together both used to see the same count, both
// pass, and the counter finished one past the cap. The increment is the check here — a row is only touched while its
// window is over or its count is under the cap — and the number of rows D1 says it changed is what decides, so no
// request can spend a count another one already spent.
async function hit(env, key, max, seconds) {
  const now = Math.floor(Date.now() / 1000);
  const res = await env.DB.prepare(
    `INSERT INTO limits (k, n, until) VALUES (?, 1, ?)
     ON CONFLICT(k) DO UPDATE SET
       n = CASE WHEN limits.until <= ? THEN 1 ELSE limits.n + 1 END,
       until = CASE WHEN limits.until <= ? THEN ? ELSE limits.until END
     WHERE limits.until <= ? OR limits.n < ?`,
  ).bind(key, now + seconds, now, now, now + seconds, now, max).run();
  const changes = res?.meta?.changes;
  if (typeof changes === 'number') return changes > 0;
  // A runtime that does not report how many rows changed falls back to reading the row this statement just wrote. The
  // decision has already been made once, atomically, so the worst this costs is an extra read.
  const row = await env.DB.prepare('SELECT n FROM limits WHERE k = ?').bind(key).first();
  return !!row && row.n <= max;
}

async function sha(text) {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('').slice(0, 32);
}

// 204 carries no body at all — passing an empty string throws in any spec-compliant runtime, so the health-report path
// was one deploy away from failing on every report it stored.
const reply = (status, text = '') => new Response(status === 204 || status === 304 ? null : text,
  { status, headers: { 'content-type': 'text/plain', 'cache-control': 'no-store' } });

function inviteJson(status, obj) {
  return new Response(JSON.stringify(obj), {
    status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
  });
}

// A Content-Length is a claim, not a measurement: a client can send a hundred bytes of header and a gigabyte of body.
// The bytes are counted as they arrive and the request is cut off at the cap, so nothing past it is buffered or stored.
// Returns null when the body went past the cap; the caller answers 413 and never sees the bytes.
async function readCapped(request, max) {
  if (!request.body) return new Uint8Array(0);
  const reader = request.body.getReader();
  const parts = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) {
      try { await reader.cancel(); } catch { /* the client may already be gone */ }
      return null;
    }
    parts.push(value);
  }
  const bytes = new Uint8Array(size);
  let at = 0;
  for (const p of parts) { bytes.set(p, at); at += p.byteLength; }
  return bytes;
}

async function report(request, env) {
  // Fail closed, before anything else: with no salt or no database there is no safe place to put a report, so none is
  // taken. A health report is the one request here that writes a hash of a person's IP, and that hash is only useless
  // to an attacker while the salt is long and secret.
  if (typeof env.SALT !== 'string' || env.SALT.length < MIN_SALT) return reply(503);
  if (!env.DB) return reply(503);
  if (request.headers.get('content-type') !== 'application/json') return reply(415);
  const len = Number(request.headers.get('content-length') || 0);
  if (!len || len > MAX_BODY) return reply(413);
  const { success } = await env.LIMIT.limit({ key: request.headers.get('cf-connecting-ip') || '' });
  if (!success) return reply(429);
  const day = await env.DB.prepare('SELECT n, until FROM limits WHERE k = ?').bind('all').first();
  if (day && day.until > Date.now() / 1000 && day.n >= DAILY_CAP) return reply(429);
  const bytes = await readCapped(request, MAX_BODY);
  if (!bytes) return reply(413);
  let r;
  try { r = JSON.parse(new TextDecoder().decode(bytes)); } catch { return reply(400); }
  if (!r || typeof r !== 'object' || !/^[0-9a-f]{32}$/.test(r.install || '') || !KINDS.has(r.kind)) return reply(400);
  const hasBlankPlayer = Object.hasOwn(r, 'blankPlayer');
  if (hasBlankPlayer && typeof r.blankPlayer !== 'boolean') return reply(400);
  // IPs are never stored: only a salted hash, used for the limit and then thrown away when the window ends
  const ip = await sha(`${env.SALT}|${request.headers.get('cf-connecting-ip') || ''}`);
  if (!(await hit(env, `ip:${ip}`, 30, 3600))) return reply(429);
  if (!(await hit(env, `id:${r.install}`, 60, 86400))) return reply(429);
  if (!(await hit(env, 'all', DAILY_CAP, 86400))) return reply(429);
  const fields = [Date.now(), r.install, r.kind, shortHealth(r.tess, 40), shortHealth(r.spotify, 40),
    shortHealth(r.macos, 40), shortHealth(r.status, 2000), shortHealth(r.body, 24 * 1024)];
  if (hasBlankPlayer) {
    // Refuse to claim the sample was stored if the nullable column has not been deployed yet.
    try {
      await env.DB.prepare('INSERT INTO reports (at, install, kind, tess, spotify, macos, status, body, blank_player) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
        .bind(...fields, r.blankPlayer ? 1 : 0)
        .run();
    } catch {
      return reply(503);
    }
  } else {
    await env.DB.prepare('INSERT INTO reports (at, install, kind, tess, spotify, macos, status, body) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .bind(...fields)
      .run();
  }
  return reply(204);
}

export default {
  async fetch(request, env) {
    const { pathname } = new URL(request.url);
    // Old updaters clear invitations only on a successful reply. No bindings or request body are needed.
    if (pathname === '/v1/support/invite/check') return inviteJson(200, { invited: false });
    if (request.method === 'POST' && pathname === '/v1/report') return report(request, env);
    if (request.method === 'GET' && (pathname === '/v1/rescue.txt' || pathname === '/v1/rescue.sig')) {
      const v = await env.RESCUE.get(pathname.slice(4));
      return v == null ? reply(404) : reply(200, v);
    }
    // The newest rescue serial, public like the order itself. No install id, no report data. Macs compare it with
    // the last order they ran; the order still has to pass the rescue key's signature before anything happens.
    // D1 is strongly consistent (KV can take ~a minute); KV stays as the fallback for old database schemas.
    if (request.method === 'GET' && pathname === '/v1/wake') {
      try {
        const row = await env.DB.prepare('SELECT serial FROM wake WHERE id = 1').first();
        if (row && Number.isInteger(row.serial)) return reply(200, String(row.serial));
      } catch {}
      const v = await env.RESCUE.get('wake');
      return v == null ? reply(204) : reply(200, v);
    }
    return reply(404);
  },
  // keep 30 days of reports and drop finished rate-limit windows
  async scheduled(_event, env) {
    await env.DB.prepare('DELETE FROM reports WHERE at < ?').bind(Date.now() - 30 * 86400 * 1000).run();
    // Retained Support cleanup (D-148): expire any previously stored unfiled reports and R2 media on schedule until
    // the owner decides to drop those tables and bucket.
    try {
      await env.DB.prepare('DELETE FROM support_reports WHERE at < ? AND issue IS NULL').bind(Date.now() - 30 * 86400 * 1000).run();
      const cutoff = Date.now() - RECORDING_DAYS * 86400 * 1000;
      const stale = await env.DB.prepare('SELECT id, recording FROM support_reports WHERE recording IS NOT NULL AND (issue IS NOT NULL OR at < ?)').bind(cutoff).all();
      for (const r of stale.results || []) await env.SUPPORT.delete(r.recording);
      await env.DB.prepare('UPDATE support_reports SET recording = NULL WHERE recording IS NOT NULL AND (issue IS NOT NULL OR at < ?)').bind(cutoff).run();
      try {
        const staleImg = await env.DB.prepare('SELECT id, image FROM support_reports WHERE image IS NOT NULL AND (issue IS NOT NULL OR at < ?)').bind(cutoff).all();
        for (const r of staleImg.results || []) if (r.image) await env.SUPPORT.delete(r.image);
        await env.DB.prepare('UPDATE support_reports SET image = NULL WHERE image IS NOT NULL AND (issue IS NOT NULL OR at < ?)').bind(cutoff).run();
      } catch { /* image column not applied yet */ }
    } catch { /* schema not applied yet, or R2 not bound: the health-report cleanup above already ran */ }
    await env.DB.prepare('DELETE FROM limits WHERE until < ?').bind(Math.floor(Date.now() / 1000)).run();
  },
};
