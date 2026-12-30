// Run with different LC_ALL and TZ values to exercise the host calendar and local midnight.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const source = readFileSync(new URL('../theme/Tess/src/core.js', import.meta.url), 'utf8');
const start = source.indexOf('let libDayKey');
const end = source.indexOf('const subOf =', start);
assert.ok(start >= 0 && end > start);
let today = new Date(2026, 11, 31, 12);
let setups = 0;
class Clock extends Date {
  constructor(...args) { super(...(args.length ? args : [today.getTime()])); }
  toLocaleDateString(...args) {
    setups++;
    return super.toLocaleDateString(...args);
  }
}
class Formatter extends Intl.DateTimeFormat {
  constructor(...args) { super(...args); setups++; }
}
const { groupOf, startLibraryDay } = runInNewContext(
  source.slice(start, end) + '\n({ groupOf, startLibraryDay })', { Date: Clock, Intl: { DateTimeFormat: Formatter } });
const item = date => ({ lastPlayedAt: date.toISOString() });
const recent = item(today);
assert.equal(groupOf(recent), 'Today');
for (const [age, label] of [[1, 'Yesterday'], [2, 'This week'], [6, 'This week'], [7, 'This month'], [30, 'This month']]) {
  assert.equal(groupOf(item(new Date(2026, 11, 31 - age))), label);
}
assert.equal(groupOf({ pinned: true }), 'Pinned');
assert.equal(groupOf({ _tessUndated: true }), 'In your library');
assert.equal(groupOf({}), 'More from your library');
assert.equal(groupOf(item(new Date(2025, 11, 31))), '2025');
assert.equal(setups, 0);

// Include every local day, even when two calendar months share one Gregorian month.
const rows = [];
for (let i = 1; i <= 334; i++) {
  const date = new Date(2026, 0, i, 0, 1);
  const row = item(date);
  rows.push(row);
  assert.equal(groupOf(row), date.toLocaleDateString(undefined, { month: 'long' }));
}
assert.equal(setups, 1);
startLibraryDay();
rows.forEach(groupOf);
assert.equal(setups, 1);
today = new Date(2027, 0, 1, 0, 1);
startLibraryDay();
assert.equal(groupOf(recent), 'Yesterday');
for (const row of rows) assert.equal(groupOf(row), '2026');
console.log('Library groups passed', new Intl.DateTimeFormat().resolvedOptions());
