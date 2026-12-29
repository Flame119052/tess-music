// The stylesheet rules tools/build.mjs refuses. CSS does not care about case, so neither do these.
// Checked by node tools/test-css-guard.mjs; not run on its own.
const cut = (text, at) => { // splits outside brackets
  const out = ['']; let depth = 0;
  for (const c of text) {
    if ('(['.includes(c)) depth++; else if (')]'.includes(c)) depth--;
    if (!depth && at.includes(c)) out.push(''); else out[out.length - 1] += c;
  }
  return out.map((t) => t.trim()).filter(Boolean);
};
const bare = (css) => css.replace(/\/\*[\s\S]*?\*\//g, '');
const PART_OF_A_CLASS = /\[\s*class\s*[*^$~|]?=/i;

// Keep source line numbers for DevTools. Only omit ordinary notes on their own lines.
// In particular, a backslash can continue a quoted value onto what looks like a comment line.
export function desktopCss(css) {
  return css.replace(/(?:^[ \t]*)?\/\*[\s\S]*?\*\//gm, (block, start) => {
    const end = start + block.length;
    if (start && css[start - 1] !== '\n') return block;
    if (end < css.length && !/[\r\n]/.test(css[end])) return block;
    const previous = css[start - 2] === '\r' ? start - 3 : start - 2;
    if (css[previous] === '\\') return block;
    if (!block.trimStart().startsWith('/* ') || /©|copyright|licen[cs]e|@preserve|SPDX/i.test(block)) return block;
    return block.replace(/[^\r\n]/g, '');
  });
}

/** Selectors that match part of a class name and then go deeper (D-200). */
export function deepClassRules(css) {
  const bad = [];
  for (const [, list] of bare(css).matchAll(/([^{}]+)\{/g))
    if (PART_OF_A_CLASS.test(list)) for (const one of cut(list, ',')) if (cut(one, ' \n>+~').slice(0, -1).some((part) => PART_OF_A_CLASS.test(part))) bad.push(one.replace(/\s+/g, ' '));
  return bad;
}

/** What login.css may not do: it styles the screen a password is typed on, so it may load nothing, and no rule may
 * depend on what was typed. Its own drawings are inline; once those are set aside, any url() left would load something. */
export function loginUnsafe(css) {
  const login = bare(css).replace(/url\("data:image\/svg\+xml,[^"]*"\)/gi, '');
  return [
    ...login.matchAll(/url\([^)]{0,60}/gi),
    ...login.matchAll(/image-set\([^)]{0,60}|@import[^;]*|\[\s*value\b[^\]]*\]|:(?:has|checked|autofill|-webkit-autofill|placeholder-shown|(?:user-)?(?:in)?valid|in-range|out-of-range)\b/gi),
  ].map(([found]) => found);
}
