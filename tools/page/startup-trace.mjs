// Test hooks only. Time the actual cache read and parse, including the cost of returning the string to JS.
// WebCrypto finishes asynchronously. Report its elapsed time separately from samples of blocking Tess work.
export const watchCache = `(() => {
  const mark = (name) => performance.mark('startup:' + name);
  const get = Storage.prototype.getItem, parse = JSON.parse, encode = TextEncoder.prototype.encode;
  Storage.prototype.getItem = function(key) {
    if (key !== 'tess:bundle') return get.call(this, key);
    Storage.prototype.getItem = get;
    mark('read');
    const value = get.call(this, key);
    mark('readEnd');
    JSON.parse = function(input, ...rest) {
      if (value !== input) return parse(input, ...rest);
      JSON.parse = parse;
      mark('parse');
      const result = parse(input, ...rest);
      mark('parseEnd');
      return result;
    };
    return value;
  };
  TextEncoder.prototype.encode = function(input) {
    if (input?.length > 100000) {
      TextEncoder.prototype.encode = encode;
      mark('verify');
    }
    return encode.call(this, input);
  };
  const set = Storage.prototype.setItem;
  Storage.prototype.setItem = function(key, value) {
    if (key === 'tess:starting') {
      Storage.prototype.setItem = set;
      mark('verified');
    }
    return set.call(this, key, value);
  };
})();`;

// Trace events can nest (e.g. V8.ParseFunction inside V8.CompileCode). Count each interval once.
export function duration(events) {
  let total = 0, end = 0;
  for (const { ts, dur } of events) {
    if (!dur || ts + dur <= end) continue;
    total += ts + dur - Math.max(ts, end);
    end = ts + dur;
  }
  return Math.round(total / 100) / 10;
}

export function startupTrace(events) {
  events.sort((a, b) => a.ts - b.ts);
  const marker = (name) => {
    const event = events.find((e) => e.name === 'startup:' + name);
    if (!event) throw Error('Missing startup marker ' + name);
    return event;
  };
  const { pid, tid, ts } = marker('bar');
  const main = events.filter((e) => e.pid === pid && e.tid === tid);
  const start = main.find((e) => e.name === 'EvaluateScript' && e.args.data?.url?.endsWith('/loader.js')).ts;
  const paint = main.find((e) => e.name === 'Paint' && e.ts >= ts);
  if (!paint) throw Error('No paint after bar mount');
  // A RunTask is a top-level chunk of main-thread work, including style and layout.
  // Clip the first and last tasks so neither navigation nor an overrun inflates a three-second window.
  const tasks = main.filter((e) => e.name === 'RunTask' && e.dur);
  if (!tasks.length || main.at(-1).ts < paint.ts + 3000000) throw Error('Incomplete startup trace');
  const busy = (from) => duration(tasks.flatMap(({ts, dur}) => {
    const end = Math.min(ts + dur, from + 3000000);
    ts = Math.max(ts, from);
    return end > ts ? [{ts, dur: end - ts}] : [];
  }));
  const before = main.filter((e) => e.ts >= start && e.ts < paint.ts);
  const after = main.filter((e) => e.ts >= paint.ts && e.ts < paint.ts + 3000000);
  const ms = (start, end) => Math.round((end - start) / 100) / 10;
  const elapsed = (a, b) => ms(marker(a).ts, marker(b).ts);
  const time = (list, ...names) => duration(list.filter((e) => names.includes(e.name)));
  const theme = (e) => e.args.data?.url?.startsWith('blob:');
  const script = before.filter((e) => e.name === 'EvaluateScript' && theme(e));
  const parse = time(before, 'V8.ParseFunction', 'V8.PreParse', 'V8.ParseProgram');
  const compile = time(before, 'v8.compile', 'V8.CompileCode');
  const layouts = (list) => list.filter((e) => e.name === 'Layout').length;
  return {
    readMs: elapsed('read', 'readEnd'),
    jsonMs: elapsed('parse', 'parseEnd'),
    verifyElapsedMs: elapsed('verify', 'verified'),
    loaderMs: duration(before.filter((e) => e.name === 'EvaluateScript' && e.ts === start)),
    backgroundThemeParseCompileMs: duration(events.filter((e) => e.pid === pid && e.name === 'v8.parseOnBackground' && theme(e) && e.ts < paint.ts)),
    mainParseMs: parse,
    mainCompileInclParseMs: compile,
    themeEvaluationMs: duration(script),
    cssParseMs: time(before, 'ParseAuthorStyleSheet'),
    styleMs: time(before, 'UpdateLayoutTree'),
    layoutMs: time(before, 'Layout'),
    layouts: layouts(before),
    mountToPaintMs: ms(ts, paint.ts),
    loaderToPaintMs: ms(start, paint.ts),
    first3sMainMs: busy(start),
    next3sMainMs: busy(paint.ts),
    next3sStyleMs: time(after, 'UpdateLayoutTree'),
    next3sLayoutMs: time(after, 'Layout'),
    next3sLayouts: layouts(after),
    next3sPaintMs: time(after, 'Paint'),
    next3sScriptMs: time(after, 'EvaluateScript', 'v8.callFunction', 'RunMicrotasks'),
  };
}
