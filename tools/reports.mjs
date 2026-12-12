// Read the health reports Tess Macs send to the inbox. Only works with the owner's Cloudflare login (wrangler login).
//   node tools/reports.mjs                 latest 40 reports, one line each
//   node tools/reports.mjs problems        only problems, failed installs and rescue runs
//   node tools/reports.mjs mac <id>        every report from one Mac
//   node tools/reports.mjs show <n>        the full report number n
//   node tools/reports.mjs macs            each Mac's latest status
//
// Support reports, from the bot people message. These are the ones that become GitHub issues:
//   node tools/reports.mjs support list                 unfiled first, one line each
//   node tools/reports.mjs support show <n>             the person's words, the diagnosis, the finished write-up
//   node tools/reports.mjs support filed <n> --issue <url>   record which issue it became
//   node tools/reports.mjs support tokens               who holds a posting token
//   node tools/reports.mjs support usage                today's support chat use, per person and shared (UTC day)
//   node tools/reports.mjs support token add <label>    mint one (printed once; only its hash is stored)
//   node tools/reports.mjs support token revoke <label> stop one working
//   node tools/reports.mjs support titles               refresh the open-issue title list the bot checks first
//
// Private Tess Support invites (#137). The Mac is named only by its 32-hex Tess install id; the database stores its
// SHA-256, never the id and never a token:
//   node tools/reports.mjs support invite add <32-hex install id> "<label>" [--hours N]   invite one Mac (default 72h)
//   node tools/reports.mjs support invites             who is invited, and whether the invite is still open
//   node tools/reports.mjs support invite revoke <id>  close an invite that has not been claimed
//
// Tests only: TESS_D1_LOCAL=<absolute folder> sends every command to the local copy of the database that
// `wrangler dev --persist-to <folder>` uses, instead of the live inbox.
import { execFileSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { basename, isAbsolute } from 'node:path';
import { fileURLToPath } from 'node:url';
import { stripInvisible } from '../support/bot/skills/tess-support/scripts/privacy.mjs';

const argv = process.argv.slice(2);
const flag = (name) => { const i = argv.indexOf(`--${name}`); return i === -1 ? '' : String(argv[i + 1] || ''); };
const [cmd = 'latest', arg] = argv;
// The live database unless TESS_D1_LOCAL names a local one. A test checks these arguments before it runs anything,
// so a local run can never fall through to --remote.
export const d1Args = (sql, env = process.env) => {
  const local = env.TESS_D1_LOCAL || '';
  if (local && !isAbsolute(local)) throw new Error('TESS_D1_LOCAL must be an absolute folder');
  // A local run uses the wrangler already on this machine; the live one fetches wrangler 4 as before.
  const runner = local ? ['--no-install', 'wrangler'] : ['-y', 'wrangler@4'];
  const where = local ? ['--local', '--persist-to', local] : ['--remote'];
  return [...runner, 'd1', 'execute', 'tess-inbox', ...where, '--json', '--command', sql];
};
const q = (sql) => JSON.parse(execFileSync('npx', d1Args(sql),
  { cwd: fileURLToPath(new URL('../inbox/', import.meta.url)), encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }))[0].results;
const hex = (v) => { if (!/^[0-9a-f]{32}$/.test(v || '')) { console.error('install ids are 32 hex characters'); process.exit(1); } return v; };
const when = (ms) => new Date(ms).toISOString().replace('T', ' ').slice(0, 16);
// The inbox strips these on write, but a row stored before that fix is still in the database: a bidi override in a
// report could otherwise reorder the line this prints, so the reading side does not trust what it finds either. The
// set is the inbox's own (privacy.mjs), imported rather than copied so the two cannot drift; line and paragraph
// separators go too, as a terminal can read them as a break.
const clean = (s) => stripInvisible(s).replace(/[\u2028\u2029]/g, '');
const line = (r) => `${String(r.id).padStart(5)}  ${when(r.at)}  ${clean(r.install).slice(0, 8)}  ${clean(r.kind).padEnd(9)}  tess ${clean(r.tess) || '?'}  spotify ${clean(r.spotify) || '?'}  macOS ${clean(r.macos) || '?'}  ${clean(r.status)}`;
const cols = 'id, at, install, kind, tess, spotify, macos, status';

const sq = (v) => String(v).replace(/'/g, "''");
const PRI = (p) => p || '?';

// The GitHub labels are "P2: medium", not "P2" — a bare priority makes `gh issue create` fail on every report.
export const LABEL = { P0: 'P0: critical', P1: 'P1: high', P2: 'P2: medium', P3: 'P3: low' };

// One line printed for Krish to paste. A single-quoted word is the only one a shell won't touch, so everything goes
// through this — the title is written by a model reading a stranger's message, and a double-quoted `$(...)` in it
// would run on his Mac the moment he pasted the line.
export const shellQuote = (v) => `'${String(v).replace(/'/g, `'\\''`)}'`;

// The body goes in through a pipe, so a title can never be read as a command and a long report never hits an argument
// limit. `support body <n>` is the other half of this line.
export const issueCommand = (r) => {
  const id = Number(r.id);
  // The id is the one number on this line that isn't fixed text, and it goes into SQL on the other side of the pipe.
  if (!Number.isInteger(id) || id < 1) throw new Error(`not a report number: ${r.id}`);
  const areas = String(r.areas || '').split(/,\s*/).filter(Boolean);
  const labels = [LABEL[r.priority], ...areas.map(clean), clean(r.kind)].filter(Boolean);
  return `node tools/reports.mjs support body ${id} | gh issue create -R Flame119052/tess-music --title ${shellQuote(clean(r.title))} ${labels.map((l) => `--label ${shellQuote(l)}`).join(' ')} --body-file -`;
};

// `support show 12`: the subcommand is argv[1], so the number is argv[2]. Reading the module-level `arg` here handed
// "show" to num() and broke show, body, filed and token alike — so the split lives in one tested place.
export const parseSupport = (args) => ({ sub: args[0], arg: args[1] });

const sha = (token) => createHash('sha256').update(token).digest('hex');

// Mint, revoke and usage are plain SQL so the chat test runs the same statements against its own database.
export const mintSql = (label, token, now = Date.now()) =>
  `INSERT INTO support_tokens (label, sha, added) VALUES ('${sq(label)}', '${sha(token)}', ${Number(now)})`;
export const revokeSql = (label, now = Date.now()) =>
  `UPDATE support_tokens SET revoked = ${Number(now)} WHERE label = '${sq(label)}' AND revoked IS NULL`;

// Private invites (#137). The Worker hashes the Mac's 32-hex install id with the same SHA-256 this file uses, so a
// row here matches the Mac that asks. Only the hash is stored: a copy of the database cannot name, invite or fake a
// Mac, and no token is ever written by this side — the Worker mints it once, at claim time.
export const inviteHours = (raw) => {
  const text = String(raw ?? '').trim();
  if (text === '') return 72;
  if (!/^\d+$/.test(text)) throw new Error('--hours must be a whole number of hours between 1 and 168');
  const hours = Number(text);
  if (!Number.isSafeInteger(hours) || hours < 1 || hours > 168) throw new Error('--hours must be a whole number of hours between 1 and 168');
  return hours;
};
export const inviteAddSql = (install, label, hours, now = Date.now()) =>
  `INSERT INTO support_invites (created_at, expires_at, install_hash, label) VALUES (${Number(now)}, ${Number(now) + hours * 3600 * 1000}, '${sha(install)}', '${sq(label)}')`;
export const inviteRevokeSql = (id, now = Date.now()) =>
  `UPDATE support_invites SET revoked_at = ${Number(now)} WHERE id = ${Number(id)} AND claimed_at IS NULL AND revoked_at IS NULL RETURNING id`;
// One word for where an invite stands. Claimed and revoked can never both be set: revoking only touches an open invite.
export const inviteStatus = (r, now = Date.now()) => {
  if (r.claimed_at) return 'claimed';
  if (r.revoked_at) return 'revoked';
  return Number(r.expires_at) > Number(now) ? 'pending' : 'expired';
};
export const inviteLine = (r, now = Date.now()) =>
  `${String(r.id).padStart(5)}  ${inviteStatus(r, now).padEnd(7)}  expires ${when(r.expires_at)}  ${clean(r.label)}`;

// The gate's counters (inbox/worker.js supportChat): chat:p and chat:tp per token hash, chat:s and chat:ts shared.
// Each row lasts until the next 00:00 UTC; a row whose window has closed is yesterday's and counts as 0.
export const usageSql = (nowSec = Math.floor(Date.now() / 1000)) => {
  const t = Number(nowSec);
  return `SELECT t.id AS ord, t.label AS who, t.revoked AS revoked, p.n AS requests, tp.n AS tokens FROM support_tokens t
    LEFT JOIN limits p ON p.k = 'chat:p:' || t.sha AND p.until > ${t}
    LEFT JOIN limits tp ON tp.k = 'chat:tp:' || t.sha AND tp.until > ${t}
    UNION ALL SELECT 9007199254740991, '(everyone)', NULL,
      (SELECT n FROM limits WHERE k = 'chat:s' AND until > ${t}), (SELECT n FROM limits WHERE k = 'chat:ts' AND until > ${t})
    ORDER BY ord`;
};

// The caps this checkout would deploy. The live Worker has whatever was deployed last, so the line says where they came from.
export const capsFrom = (toml) => {
  const v = (name) => (toml.match(new RegExp(`^${name} = "(\\d+)"`, 'm')) || [])[1] || '?';
  return {
    personRequests: v('SUPPORT_CHAT_PERSON_REQUESTS'), sharedRequests: v('SUPPORT_CHAT_SHARED_REQUESTS'),
    personTokens: v('SUPPORT_CHAT_PERSON_TOKENS'), sharedTokens: v('SUPPORT_CHAT_SHARED_TOKENS'),
  };
};

export const usageLines = (rows, caps) => rows.map((r) => {
  const everyone = r.who === '(everyone)';
  const reqCap = everyone ? caps.sharedRequests : caps.personRequests;
  const tokCap = everyone ? caps.sharedTokens : caps.personTokens;
  const state = everyone ? '' : (r.revoked ? '  REVOKED' : '  active');
  return `${String(r.who).padEnd(24)}  ${r.requests ?? 0} of ${reqCap} requests  ${r.tokens ?? 0} of ${tokCap} tokens${state}`;
});

function support() {
  const { sub, arg } = parseSupport(argv.slice(1));
  const num = (v) => { const n = Number(v); if (!Number.isInteger(n) || n < 1) { console.error('a support report number is a positive integer'); process.exit(1); } return n; };

  if (sub === 'list') {
    const rows = q(`SELECT id, at, person, priority, areas, kind, title, install, issue FROM support_reports ORDER BY (issue IS NULL) DESC, at DESC LIMIT 60`);
    if (!rows.length) { console.log('no support reports'); return; }
    // Unfiled first: those are the ones waiting on somebody.
    for (const r of rows) {
      console.log(`${String(r.id).padStart(5)}  ${when(r.at)}  ${clean(PRI(r.priority))}  ${clean(r.areas).padEnd(28)}  ${(r.issue ? 'filed' : 'UNFILED').padEnd(7)}  ${clean(r.title)}${r.install ? `  [${clean(r.install).slice(0, 8)}]` : ''}`);
    }
    return;
  }

  if (sub === 'show') {
    const n = num(arg);
    const [r] = q(`SELECT * FROM support_reports WHERE id = ${n}`);
    if (!r) { console.log('no such support report'); return; }
    const areas = (r.areas || '').split(/,\s*/).filter(Boolean);
    console.log(`support report ${r.id} · ${when(r.at)} · from ${clean(r.person) || '?'}`);
    console.log(`suggested labels: ${[clean(r.priority), ...areas.map(clean), clean(r.kind)].filter(Boolean).join(', ')}`);
    console.log(`tess ${clean(r.tess) || '?'} · spotify ${clean(r.spotify) || '?'} · macOS ${clean(r.macos) || '?'}${r.install ? ` · install ${clean(r.install)}` : ''}`);
    console.log(r.issue ? `filed as ${clean(r.issue)}` : 'not filed yet');
    // The recording is in R2 and never served back; this is the only place it is named.
    console.log(r.recording ? `recording in R2: ${clean(r.recording)} (deleted when filed, or at 14 days)` : 'no recording');
    console.log(r.image ? `image in R2: ${clean(r.image)} (deleted when filed, or at 14 days)` : 'no image');
    console.log(`\n--- what they said\n${clean(r.words) || '(nothing)'}\n\n--- what the bot worked out\n${clean(r.diagnosis) || '(nothing)'}\n\n--- the finished write-up\n${clean(r.body) || '(nothing)'}`);
    console.log(`\nfile it with:\n  ${issueCommand(r)}`);
    console.log(`then record it: node tools/reports.mjs support filed ${r.id} --issue <url>`);
    return;
  }

  if (sub === 'body') {
    // Only the write-up, so it can be piped straight into `gh issue create --body-file -`.
    const [r] = q(`SELECT body FROM support_reports WHERE id = ${num(arg)}`);
    if (!r) { console.error('no such support report'); process.exit(1); }
    process.stdout.write(clean(r.body));
    return;
  }

  if (sub === 'filed') {
    const n = num(arg);
    const url = flag('issue');
    if (!/^https:\/\/github\.com\/Flame119052\/tess-music\/issues\/\d+$/.test(url)) {
      console.error('--issue must be a github.com/Flame119052/tess-music/issues/<n> url');
      process.exit(1);
    }
    const [r] = q(`SELECT id FROM support_reports WHERE id = ${n}`);
    if (!r) { console.error('no such support report'); process.exit(1); }
    q(`UPDATE support_reports SET issue = '${sq(url)}', filed_at = ${Date.now()} WHERE id = ${n}`);
    console.log(`support report ${n} recorded as ${url}`);
    return;
  }

  if (sub === 'titles') {
    // The bot has no GitHub login, so it gets titles only: enough to spot a duplicate, and nothing that could be a
    // person's words. `gh` uses Krish's own auth here, on his machine.
    const list = JSON.parse(execFileSync('gh', ['issue', 'list', '-R', 'Flame119052/tess-music', '--state', 'open', '--limit', '500', '--json', 'number,title'], { encoding: 'utf8' }));
    const now = Date.now();
    q('DELETE FROM issue_titles');
    if (list.length) {
      const values = list.map((i) => `(${Number(i.number)}, '${sq(i.title)}', ${now})`).join(',');
      q(`INSERT INTO issue_titles (n, title, updated) VALUES ${values}`);
    }
    console.log(`cached ${list.length} open issue titles for the bot`);
    return;
  }

  if (sub === 'tokens') {
    const rows = q(`SELECT id, label, added, revoked FROM support_tokens ORDER BY id`);
    if (!rows.length) { console.log('no support tokens — nothing can post a support report yet'); return; }
    for (const t of rows) console.log(`${t.label}  ${t.revoked ? 'REVOKED' : 'active'}  added ${when(t.added)}`);
    return;
  }

  if (sub === 'usage') {
    const caps = capsFrom(readFileSync(fileURLToPath(new URL('../inbox/wrangler.toml', import.meta.url)), 'utf8'));
    console.log('support chat today (resets 00:00 UTC; caps as in inbox/wrangler.toml, a token cap of 0 is off)');
    for (const l of usageLines(q(usageSql()), caps)) console.log(l);
    return;
  }

  if (sub === 'token' && ['add', 'revoke'].includes(arg)) {
    const label = argv.slice(3).filter((a) => !a.startsWith('--')).join(' ').trim();
    if (!label) { console.error(`usage: support token ${arg} <label>`); process.exit(1); }
    if (arg === 'revoke') {
      // A label that matches nothing is still a successful UPDATE. RETURNING id is the row that actually changed.
      const rows = q(`${revokeSql(label)} RETURNING id`);
      if (!Array.isArray(rows) || rows.length === 0) {
        console.error(`no active token labelled "${label}" — run support tokens to see exact names`);
        process.exit(1);
      }
      console.log(`revoked any active token labelled "${label}" — it stops working on the next request`);
      return;
    }
    // 32 random bytes, printed once. Only the SHA-256 goes to the database, so this output is the only copy.
    const token = 'tess_' + randomBytes(32).toString('hex');
    q(mintSql(label, token));
    console.log(`token for "${label}":\n\n${token}\n\nIt is shown once and only its hash is stored. Send it to that person on its own (support/RUNBOOK-mac.md), or put it on the server that runs the bot.`);
    return;
  }

  if (sub === 'invites') {
    const rows = q('SELECT id, created_at, expires_at, label, claimed_at, revoked_at FROM support_invites ORDER BY id DESC LIMIT 60');
    if (!rows.length) {
      console.log('no Tess Support invites — add one with: node tools/reports.mjs support invite add <32-hex install id> "<label>"');
      return;
    }
    for (const r of rows) console.log(inviteLine(r));
    return;
  }

  if (sub === 'invite' && ['add', 'revoke'].includes(arg)) {
    if (arg === 'revoke') {
      // A revoke of an invite that is already claimed or revoked must not pretend it worked: RETURNING is the row
      // that actually changed.
      const id = num(argv[3]);
      const rows = q(inviteRevokeSql(id));
      if (!Array.isArray(rows) || rows.length === 0) {
        console.error(`no pending invite ${id} — run support invites to see them`);
        process.exit(1);
      }
      console.log(`invite ${id} revoked — that Mac is no longer invited`);
      return;
    }
    const install = hex(argv[3]);
    // The label is the words after the install id, without the flag or its value: `--hours` may sit anywhere.
    const words = [];
    for (let i = 4; i < argv.length; i++) {
      const a = argv[i];
      if (a === '--hours') { i++; continue; }
      if (a.startsWith('--')) continue;
      words.push(a);
    }
    const label = words.join(' ').trim();
    if (!label) {
      console.error('usage: support invite add <32-hex install id> "<label>" [--hours N]');
      process.exit(1);
    }
    const inline = argv.find((a) => a.startsWith('--hours='));
    let hours;
    try {
      hours = inviteHours(inline ? inline.slice('--hours='.length) : flag('hours'));
    } catch (err) {
      console.error(err.message);
      process.exit(1);
    }
    const now = Date.now();
    const rows = q(`${inviteAddSql(install, label, hours, now)} RETURNING id`);
    const id = rows?.[0]?.id;
    if (!Number.isInteger(id)) {
      console.error('the database did not return the new invite');
      process.exit(1);
    }
    console.log(`invite ${id} for "${label}" — expires ${when(now + hours * 3600 * 1000)} (${hours} hours)`);
    console.log('That Mac sees one native "Install Tess Support?" dialog the next time it checks for updates. Nothing is sent to its Spotify, and nothing about Tess Support is downloaded before it says yes.');
    return;
  }

  console.error('usage: support list | show <n> | body <n> | filed <n> --issue <url> | tokens | usage | token add <label> | token revoke <label> | titles | invite add <32-hex install id> "<label>" [--hours N] | invites | invite revoke <id>');
  process.exit(1);
}

function main() {
if (cmd === 'support') {
  support();
} else if (cmd === 'show') {
  const [r] = q(`SELECT * FROM reports WHERE id = ${Number(arg) | 0}`);
  if (!r) { console.log('no such report'); process.exit(0); }
  console.log(line(r), `\ninstall id ${clean(r.install)}\n\n${clean(r.body)}`);
} else if (cmd === 'mac') {
  q(`SELECT ${cols} FROM reports WHERE install = '${hex(arg)}' ORDER BY at DESC LIMIT 100`).forEach((r) => console.log(line(r)));
} else if (cmd === 'macs') {
  q(`SELECT ${cols}, MAX(at) AS at FROM reports GROUP BY install ORDER BY at DESC`).forEach((r) => console.log(line(r)));
} else if (cmd === 'problems') {
  q(`SELECT ${cols} FROM reports WHERE kind IN ('problem', 'install', 'rescue') ORDER BY at DESC LIMIT 60`).forEach((r) => console.log(line(r)));
} else {
  q(`SELECT ${cols} FROM reports ORDER BY at DESC LIMIT 40`).forEach((r) => console.log(line(r)));
}
}

// Imported by tools/test-reports.mjs, so the CLI only runs when this file is the entry point.
if (basename(process.argv[1] || '') === 'reports.mjs') main();
