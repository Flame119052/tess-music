// What the loader's cache check costs at Spotify start: one Ed25519 verify of the JS and one of the CSS.
// Run: node tools/test-loader-perf.mjs        (budget: ≤5 ms for both, from the #72 plan)
import { webcrypto } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const js = readFileSync(`${root}theme/Tess/theme.js`);
const css = readFileSync(`${root}theme/Tess/user.css`);
const keys = await webcrypto.subtle.generateKey({ name: 'Ed25519' }, true, ['sign', 'verify']);
const sig = async (bytes) => webcrypto.subtle.sign('Ed25519', keys.privateKey, bytes);
const sha = async (bytes) => [...new Uint8Array(await webcrypto.subtle.digest('SHA-256', bytes))].map((b) => b.toString(16).padStart(2, '0')).join('');
const sigJs = await sig(js);
const sigCss = await sig(css);
const jsSha = await sha(js);
const cssSha = await sha(css);
const envBytes = new TextEncoder().encode(JSON.stringify({ version: '0.2.72', js: 'theme.js', css: 'user.css', jsSha, cssSha, rev: 10 }));
const sigEnv = await sig(envBytes);
const rawPub = await webcrypto.subtle.exportKey('raw', keys.publicKey);
const runs = 200;
const times = [];
const fullTimes = [];
for (let i = 0; i < runs; i++) {
  const t = performance.now();
  const ok = (await webcrypto.subtle.verify('Ed25519', keys.publicKey, sigJs, js)) &&
    (await webcrypto.subtle.verify('Ed25519', keys.publicKey, sigCss, css));
  if (!ok) throw new Error('verify failed');
  times.push(performance.now() - t);

  // Full verified(b) check: importKey + 3 Ed25519 verifies (js, css, envelope) + 2 SHA-256 hashes, in parallel.
  const t2 = performance.now();
  const pub = await webcrypto.subtle.importKey('raw', rawPub, { name: 'Ed25519' }, false, ['verify']);
  const [okJs, okCss, okEnv, hJs, hCss] = await Promise.all([
    webcrypto.subtle.verify('Ed25519', pub, sigJs, js),
    webcrypto.subtle.verify('Ed25519', pub, sigCss, css),
    webcrypto.subtle.verify('Ed25519', pub, sigEnv, envBytes),
    webcrypto.subtle.digest('SHA-256', js),
    webcrypto.subtle.digest('SHA-256', css),
  ]);
  if (!okJs || !okCss || !okEnv || !hJs.byteLength || !hCss.byteLength) throw new Error('full verify failed');
  fullTimes.push(performance.now() - t2);
}
times.sort((a, b) => a - b);
fullTimes.sort((a, b) => a - b);
const mean = times.reduce((a, b) => a + b, 0) / runs;
const p95 = times[Math.floor(runs * 0.95)];
const fullMean = fullTimes.reduce((a, b) => a + b, 0) / runs;
const fullP95 = fullTimes[Math.floor(runs * 0.95)];
console.log(`loader verify (2 sigs): ${(js.length + css.length) / 1024 | 0} KB, ${runs} runs, mean ${mean.toFixed(2)} ms, p95 ${p95.toFixed(2)} ms, max ${times.at(-1).toFixed(2)} ms`);
console.log(`loader full verified() (importKey + 3 sigs + 2 sha256): mean ${fullMean.toFixed(2)} ms, p95 ${fullP95.toFixed(2)} ms, max ${fullTimes.at(-1).toFixed(2)} ms`);
if (p95 > 5 || fullP95 > 5) { console.error('over the 5 ms budget'); process.exit(1); }
console.log('perf budget met (≤5 ms for both verifies and full verified())');
