import assert from 'node:assert/strict';
import { test } from 'node:test';
import { BRIDGE_SOURCE, GDOCS_ORIGIN, readBridgeMessage } from '../src/content/gdocs-protocol.ts';

const win = {};
const event = (data: unknown, overrides: Partial<{ source: unknown; origin: string }> = {}) => ({ source: win, origin: GDOCS_ORIGIN, data, ...overrides });
const request = { source: BRIDGE_SOURCE, to: 'main', type: 'extract', id: 'abc' };
const result = { source: BRIDGE_SOURCE, to: 'isolated', type: 'extract-result', id: 'abc', ok: true, text: 'Olá' };

test('accepts well-formed messages from the same window on docs.google.com', () => {
  assert.deepEqual(readBridgeMessage(event(request), win, 'main'), request);
  assert.deepEqual(readBridgeMessage(event(result), win, 'isolated'), result);
  assert.ok(readBridgeMessage(event({ ...result, ok: false, text: undefined, error: 'x' }), win, 'isolated'));
});

test('rejects other windows/frames and other origins', () => {
  assert.equal(readBridgeMessage(event(request, { source: {} }), win, 'main'), null);
  assert.equal(readBridgeMessage(event(request, { source: null }), win, 'main'), null);
  assert.equal(readBridgeMessage(event(request, { origin: 'https://evil.example' }), win, 'main'), null);
  assert.equal(readBridgeMessage(event(request, { origin: 'https://docs.google.com.evil.example' }), win, 'main'), null);
});

test('rejects foreign, misaddressed or malformed payloads', () => {
  for (const data of [null, 'string', 42, { ...request, source: 'other-extension' }, { ...request, id: '' }, { ...request, id: 1 }, { ...request, type: 'extract-result' }]) {
    assert.equal(readBridgeMessage(event(data), win, 'main'), null, JSON.stringify(data));
  }
  assert.equal(readBridgeMessage(event(request), win, 'isolated'), null); // addressed to MAIN
  assert.equal(readBridgeMessage(event(result), win, 'main'), null); // addressed to ISOLATED
  assert.equal(readBridgeMessage(event({ ...result, ok: 'yes' }), win, 'isolated'), null);
  assert.equal(readBridgeMessage(event({ ...result, text: { html: '<img onerror>' } }), win, 'isolated'), null);
});
