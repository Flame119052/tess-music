import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

const source = readFileSync(new URL('../theme/Tess/src/core.js', import.meta.url), 'utf8');
const bridge = source.slice(source.indexOf('function connectPlayer('), source.indexOf('  connectPlayer(P,'));

function setup(initial = {}) {
  const events = new EventEmitter();
  const received = [];
  const player = { ...initial, dispatchEvent: e => received.push(e.type) };
  const api = { getEvents: () => events, _state: { isPaused: true } };
  let dispose;
  vm.runInNewContext(bridge + 'connectPlayer(player, api)', {
    player, api, onDispose: fn => { dispose = fn; },
  });
  return { player, api, events, received, dispose };
}

test('an empty start can play, pause, change tracks and detach', () => {
  const { player, api, events, received, dispose } = setup();
  assert.equal(player.origin, api);
  assert.equal(player.data.item, undefined);
  api._state = { item: { uri: 'one' }, isPaused: false };
  events.emit('update');
  events.emit('update');
  api._state.isPaused = true;
  events.emit('update');
  api._state.item = { uri: 'two' };
  events.emit('update');
  assert.deepEqual(received, ['songchange', 'onplaypause', 'onplaypause', 'songchange']);
  assert.equal(player.data.item.uri, 'two');
  dispose();
  assert.equal(events.listenerCount('update'), 0);
  assert.equal(player.origin, undefined);
  assert.equal(player.data, undefined);
});

test('a working native player stays in charge', () => {
  const origin = {};
  const { player, events } = setup({ origin });
  assert.equal(player.origin, origin);
  assert.equal(events.listenerCount('update'), 0);
});

test('late native state survives updates and disposal', () => {
  const { player, events, dispose } = setup();
  const native = { item: { uri: 'native' } };
  player.data = native;
  events.emit('update');
  dispose();
  assert.equal(player.data, native);
  assert.equal(events.listenerCount('update'), 0);
});
