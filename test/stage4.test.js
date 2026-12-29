'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { createConflictHandler } = require('../src/polling');
const { normalizePrice } = require('../src/webapp/api');

test('price shorthand', () => {
  assert.strictEqual(normalizePrice('30k'), '30000.00');
  assert.strictEqual(normalizePrice('1.5K'), '1500.00');
  assert.strictEqual(normalizePrice('30000'), '30000');
  assert.strictEqual(normalizePrice('-5k'), '-5k');
});

test('409 backs off and restarts polling once', async () => {
  let starts = 0;
  const logs = [];
  const bot = { stopPolling: async () => {}, startPolling: async () => { starts += 1; } };
  const handler = createConflictHandler(bot, { log: (m) => logs.push(m), base: 5 });
  handler.conflict();
  handler.conflict();
  await new Promise((done) => setTimeout(done, 40));
  handler.stop();
  assert.strictEqual(starts, 1);
  assert.strictEqual(logs.length, 1);
});
