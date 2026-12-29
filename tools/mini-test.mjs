// The check workflow restores only an exact match for the Swift inputs and the Mac image.
// Always run the executable. Outside that workflow, build it in a fresh temporary directory.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export function runMiniTest(name, args, options) {
  const cache = process.env.GITHUB_ACTIONS === 'true' && process.env.TESS_MINI_TEST_DIR;
  const dir = cache || mkdtempSync(join(tmpdir(), 'tess-mini-test-'));
  const binary = join(dir, name);
  if (cache) console.time(`Mini ${name} test`);
  try {
    if (!cache || !existsSync(binary)) {
      mkdirSync(dir, { recursive: true });
      if (cache) console.log(`Compiling Mini ${name} test`);
      execFileSync('swiftc', [...args, '-o', binary], { stdio: 'inherit' });
    }
    return execFileSync(binary, [], options);
  } finally {
    if (cache) console.timeEnd(`Mini ${name} test`);
    else rmSync(dir, { recursive: true, force: true });
  }
}
