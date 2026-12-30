// What the build refuses in the stylesheets, in any letter case (#293, D-200). Run: node tools/test-css-guard.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { deepClassRules, desktopCss, loginUnsafe } from './css-guard.mjs';

assert.equal(desktopCss('/* one */\n  /* two\n     lines */\na{}'), '\n\n\na{}');
assert.equal(desktopCss('a{}\r\n/* two\r\nlines */\r\nb{}'), 'a{}\r\n\r\n\r\nb{}');
for (const css of [
  '/*! keep */', '/* Copyright 2026 */', '/* @license MIT */', '/*# sourceMappingURL=a */',
  'a/* note */b{}', 'a{content:"/* words */"}', 'a{background:url("data:text/plain,/* x */")}',
  'a{content:"first\\\n/* literal */\\\nlast"}', 'a{} /* inline\n/* also inline */\nb{}',
  'a{content:"first\\\r\n/* literal */\r\nb{}', 'a{content:"first\\\n/* literal */\nb{}',
]) assert.equal(desktopCss(css), css);

const refused = [
  '.a{background:url(https://example.invalid/a.png)}', '.a{background:URL(https://example.invalid/a.png)}', '.a{background:Url("a.png")}',
  '@import "x.css";', '@IMPORT url(x.css);', '.a{background:image-set("a.png" 1x)}',
  'input[value^="a"]{color:red}', 'INPUT[VALUE^="a"]{color:red}', 'input[ Value ]{color:red}',
  '.a:has(input){color:red}', '.a:HAS(input){color:red}', 'input:Checked{color:red}', 'input:PLACEHOLDER-SHOWN{color:red}',
  'input:-webkit-AutoFill{color:red}', 'input:User-Invalid{color:red}', 'input:IN-RANGE{color:red}',
];
for (const css of refused) assert.notDeepEqual(loginUnsafe(css), [], `let through: ${css}`);
for (const css of [
  '.a{background:url("data:image/svg+xml,%3Csvg fill=\'url(%23c)\'%3E%3C/svg%3E")}', '.a:focus-visible{outline:2px solid #fff}',
  '/* url(x.png) @import :has() */ .a{color:#fff}', readFileSync(new URL('../theme/Tess/login.css', import.meta.url), 'utf8'),
]) assert.deepEqual(loginUnsafe(css), [], `refused: ${css.slice(0, 80)}`);

for (const css of ['[class*="x"] div{a:b}', '[CLASS*="x"] div{a:b}', '.a [Class^=x]>.b{a:b}']) assert.equal(deepClassRules(css).length, 1, css);
for (const css of ['div [class*="x"]{a:b}', '[data-class="x"] div{a:b}']) assert.deepEqual(deepClassRules(css), [], css);
console.log('stylesheet guard tests passed');
