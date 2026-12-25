import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const box = mkdtempSync(join(tmpdir(), 'tess-mini-playback-'));
try {
  const output = join(box, 'test');
  execFileSync('swiftc', ['-D', 'TESS_MINI_TEST', '-parse-as-library',
    ...['MiniGate.swift', 'TessMini.swift', 'MiniPlaybackTest.swift'].map(file => join(root, 'mini', file)),
    '-o', output], { stdio: 'inherit' });
  execFileSync(output, [], { stdio: 'inherit' });
} finally {
  rmSync(box, { recursive: true, force: true });
}
