import { runMiniTest } from './mini-test.mjs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
runMiniTest('playback', ['-D', 'TESS_MINI_TEST', '-parse-as-library',
  ...['MiniGate.swift', 'TessMini.swift', 'MiniPlaybackTest.swift'].map(file => join(root, 'mini', file)),
], { stdio: 'inherit' });
