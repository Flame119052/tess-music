// Builds tess-patcher-windows.tar.gz: the patcher, the signature checker and Spicetify's vendored helper files.
// Used by tools/release.mjs and tools/test-windows.mjs.
import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, rmSync } from 'node:fs';

export function writeWindowsPackage({ root, build, publicKey }) {
  const dir = `${build}windows/`;
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  const env = { ...process.env, CGO_ENABLED: '0', GOOS: 'windows', GOARCH: 'amd64' };
  const go = (args) => execFileSync('go', ['build', ...args], { cwd: `${root}patcher`, env, stdio: 'inherit' });
  go(['-ldflags', '-s -w -X main.version=2.46.4', '-o', `${dir}tess-patcher.exe`, '.']);
  // Tests pass their own throwaway key; a release uses the key compiled into tessverify.
  go(['-trimpath', '-buildvcs=false', '-ldflags', `-s -w${publicKey ? ` -X main.publicKey=${publicKey}` : ''}`, '-o', `${dir}tess-verify.exe`, './tessverify']);
  cpSync(`${root}patcher/prebuilt/spicetify-2.46.4/jsHelper`, `${dir}jsHelper`, { recursive: true });
  for (const file of ['prebuilt/spicetify-2.46.4/css-map.json', 'LICENSE', 'NOTICE.md']) {
    cpSync(`${root}patcher/${file}`, `${dir}${file.split('/').pop()}`);
  }
  for (const d of ['Themes', 'Extensions', 'CustomApps']) mkdirSync(`${dir}${d}`);
  execFileSync('tar', ['-czf', '../tess-patcher-windows.tar.gz', '.'], { cwd: dir, stdio: 'inherit' });
  return `${build}tess-patcher-windows.tar.gz`;
}
