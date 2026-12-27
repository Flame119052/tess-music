// What opening a page costs, and which CSS rules it is spent on. Usage: node tools/trace-page.mjs [out.json] [/path ...]
// (about 20 s; defaults: Liked Songs, Search, Home. Changes the page in Spotify and ends on the last path. Plays nothing.)
import { writeFileSync } from 'node:fs';
const args = process.argv.slice(2);
const out = args.find((a) => a.endsWith('.json')), paths = args.filter((a) => a.startsWith('/') && !a.endsWith('.json'));
if (!paths.length) paths.push('/collection/tracks', '/search', '/');
const targets = await (await fetch(`http://localhost:${process.env.PORT || 9222}/json`)).json();
const page = targets.find((t) => t.type === 'page' && t.url.includes(process.env.PAGE || 'xpui'));
const ws = new WebSocket(page.webSocketDebuggerUrl); let id = 0, events = [], done; const pending = new Map();
ws.onmessage = (e) => { const m = JSON.parse(e.data); if (m.method === 'Tracing.dataCollected') events.push(...m.params.value); if (m.method === 'Tracing.tracingComplete') done(); pending.get(m.id)?.(m); pending.delete(m.id); };
await new Promise((r) => (ws.onopen = r));
const send = (method, params = {}) => new Promise((r) => { pending.set(++id, r); ws.send(JSON.stringify({ id, method, params })); });
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const go = (p) => send('Runtime.evaluate', { expression: `Spicetify.Platform.History.push(${JSON.stringify(p)})` });
const WORK = { UpdateLayoutTree: 'style', Layout: 'layout', PrePaint: 'prepaint', Paint: 'paint', Layerize: 'layerize', Commit: 'commit', FunctionCall: 'script', EvaluateScript: 'script', MinorGC: 'gc', MajorGC: 'gc', FireAnimationFrame: 'script', TimerFire: 'script' };
async function trace(path, selectors) {
  events = [];
  await send('Tracing.start', { transferMode: 'ReportEvents', traceConfig: { includedCategories: ['devtools.timeline', 'v8', ...(selectors ? ['disabled-by-default-blink.debug', 'disabled-by-default-devtools.timeline.stack', 'disabled-by-default-devtools.timeline.invalidationTracking'] : [])], excludedCategories: ['*'] } });
  await go(path); await wait(1600);
  const fin = new Promise((r) => (done = r)); await send('Tracing.end'); await fin;
  return events;
}
const report = {};
for (const path of paths) {
  // once plain for honest times, once more with every rule timed (that alone makes style several times slower)
  const plain = await trace(path, false), sum = {}, styles = [];
  const main = plain.filter((e) => e.name === 'UpdateLayoutTree' && e.ph === 'X').sort((a, b) => b.dur - a.dur)[0];
  for (const e of plain) {
    if (e.ph !== 'X' || !WORK[e.name] || (main && (e.pid !== main.pid || e.tid !== main.tid))) continue;
    sum[WORK[e.name]] = (sum[WORK[e.name]] || 0) + e.dur / 1000;
    if (e.name === 'UpdateLayoutTree') styles.push([e.args?.elementCount || 0, +(e.dur / 1000).toFixed(1)]);
  }
  const long = plain.filter((e) => e.name === 'RunTask' && main && e.pid === main.pid && e.tid === main.tid && e.dur > 50000).map((e) => Math.round(e.dur / 1000));
  await go(paths[(paths.indexOf(path) + paths.length - 1) % paths.length]); await wait(1200);
  const rules = new Map();
  for (const e of await trace(path, true)) for (const t of e.args?.selector_stats?.selector_timings || []) {
    const r = rules.get(t.selector) || { us: 0, tries: 0, hits: 0, slow: 0 };
    r.us += t['elapsed (us)'] || 0; r.tries += t.match_attempts || 0; r.hits += t.match_count || 0; rules.set(t.selector, r);
  }
  // who asked: every restyle or layout forced in the middle of a script, by the function that forced it, and what made
  // large parts of the window need new styles
  const forced = new Map(), causes = new Map();
  const where = (f) => (f ? `${f.functionName || '(anonymous)'} ${String(f.url || '').split('/').pop().slice(0, 40)}:${f.lineNumber}` : '');
  const add = (map, key, ms) => { const r = map.get(key) || [0, 0]; r[0] += ms; r[1]++; map.set(key, r); };
  for (const e of events) {
    const d = e.args?.data || {}, stack = d.stackTrace || e.args?.beginData?.stackTrace || [];
    if (e.ph === 'X' && /^(UpdateLayoutTree|Layout)$/.test(e.name) && stack.length) add(forced, `${e.name === 'Layout' ? 'layout' : 'style'} ${stack.slice(0, 3).map(where).join(' < ')}`, e.dur / 1000);
    if (/^(StyleRecalcInvalidationTracking|StyleInvalidatorInvalidationTracking|ScheduleStyleInvalidationTracking)$/.test(e.name)) {
      const what = [e.name.replace(/Tracking$/, ''), d.reason || '', d.extraData || '', d.changedClass || d.changedAttribute || d.changedPseudo || '', d.nodeName || '', d.subtree ? 'WHOLE SUBTREE' : ''].join(' | ');
      add(causes, `${what} | ${where(stack[0])}`, 0);
    }
  }
  const top = (map, by, n) => [...map].sort((a, b) => b[1][by] - a[1][by]).slice(0, n).map(([k, [ms, n]]) => [+ms.toFixed(1), n, k.slice(0, 300)]);
  const total = [...rules.values()].reduce((t, r) => t + r.us, 0);
  report[path] = { ms: Object.fromEntries(Object.entries(sum).map(([k, v]) => [k, Math.round(v)])), long, styleRuns: styles.length, biggest: styles.sort((a, b) => b[1] - a[1]).slice(0, 8), rulesMs: Math.round(total / 1000), forced: top(forced, 0, 30), whole: top(new Map([...causes].filter(([k]) => /html|HTML|body|BODY|WHOLE/.test(k))), 1, 40), rules: [...rules].sort((a, b) => b[1].us - a[1].us).slice(0, 45).map(([s, r]) => [Math.round(r.us), r.tries, r.hits, s.slice(0, 260)]) };
  console.log(path, JSON.stringify({ ...report[path], rules: undefined, forced: undefined, whole: undefined }));
  for (const r of report[path].forced.slice(0, 14)) console.log('  forced', r.join('  '));
  for (const r of report[path].whole.slice(0, 14)) console.log('  whole', r.slice(1).join('  '));
  for (const r of report[path].rules.slice(0, 12)) console.log('  ', r.join('  '));
}
if (out) writeFileSync(out, JSON.stringify(report, null, 1));
ws.close(); process.exit(0);
