import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';

// An exited child can still have a PID until it is reaped. Check for a live process
// immediately, including one that ignored TERM, without giving a late exit extra time.
export const running = (pid) => {
  assert.ok(Number.isInteger(pid) && pid > 1, 'the driver recorded a child PID');
  try {
    const stat = execFileSync('/bin/ps', ['-o', 'stat=', '-p', String(pid)], { encoding: 'utf8' }).trim();
    return stat !== '' && !stat.startsWith('Z');
  } catch (error) {
    if (error.status === 1 && !error.stderr?.trim()) return false; // no matching PID
    throw error;
  }
};
