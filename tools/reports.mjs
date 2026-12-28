// Read the health reports Tess Macs send to the inbox. Only works with the owner's Cloudflare login (wrangler login).
//   node tools/reports.mjs                 latest 40 reports, one line each
//   node tools/reports.mjs problems        only problems, failed installs and rescue runs
//   node tools/reports.mjs mac <id>        every report from one Mac
//   node tools/reports.mjs show <n>        the full report number n
//   node tools/reports.mjs macs            each Mac's latest status
//
// Tests only: TESS_D1_LOCAL=<absolute folder> sends every command to the local copy of the database that
// `wrangler dev --persist-to <folder>` uses, instead of the live inbox.
import { execFileSync } from 'node:child_process';
import { basename, isAbsolute } from 'node:path';
import { fileURLToPath } from 'node:url';
import { stripInvisible as clean } from '../shared/report-text.mjs';

const argv = process.argv.slice(2);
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
// report could otherwise reorder the line this prints, so the reading side does not trust what it finds either.
const cleanLine = (s) => clean(s).replace(/[\r\n\t\u2028\u2029]+/g, ' ');
const line = (r) => `${String(r.id).padStart(5)}  ${when(r.at)}  ${cleanLine(r.install).slice(0, 8)}  ${cleanLine(r.kind).padEnd(9)}  tess ${cleanLine(r.tess) || '?'}  spotify ${cleanLine(r.spotify) || '?'}  macOS ${cleanLine(r.macos) || '?'}  ${cleanLine(r.status)}`;
const cols = 'id, at, install, kind, tess, spotify, macos, status';

function main() {
  if (cmd === 'show') {
    const [r] = q(`SELECT * FROM reports WHERE id = ${Number(arg) | 0}`);
    if (!r) { console.log('no such report'); process.exit(0); }
    console.log(line(r), `\ninstall id ${cleanLine(r.install)}\n\n${clean(r.body)}`);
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
