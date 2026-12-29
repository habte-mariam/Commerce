'use strict';
const test = require('node:test');
const assert = require('node:assert');
const crypto = require('node:crypto');
const { verifyInitData, authenticate } = require('../src/webapp/auth');

const TOKEN = '123:TEST';
function sign(id, authDate = Math.floor(Date.now() / 1000)) {
  const data = { auth_date: String(authDate), user: JSON.stringify({ id }) };
  const check = Object.keys(data).sort().map((k) => `${k}=${data[k]}`).join('\n');
  const secret = crypto.createHmac('sha256', 'WebAppData').update(TOKEN).digest();
  const hash = crypto.createHmac('sha256', secret).update(check).digest('hex');
  return new URLSearchParams({ ...data, hash }).toString();
}
const req = (authorization) => ({ headers: { authorization } });

test('accepts valid initData', () => {
  assert.strictEqual(verifyInitData(sign(42), TOKEN).id, 42);
});

test('rejects forged, expired and wrong-token data', () => {
  assert.strictEqual(verifyInitData(sign(42).replace('42', '43'), TOKEN), null);
  assert.strictEqual(verifyInitData(sign(42, 1000), TOKEN), null);
  assert.strictEqual(verifyInitData(sign(42), '999:OTHER'), null);
});

test('maps admins', () => {
  const opts = { botToken: TOKEN, adminIds: [42], env: {} };
  assert.strictEqual(authenticate(req(`tma ${sign(42)}`), opts).isAdmin, true);
  assert.strictEqual(authenticate(req(`tma ${sign(7)}`), opts).isAdmin, false);
});

test('dev mock is gated', () => {
  const run = (env) => authenticate(req('dev 42'), { botToken: TOKEN, env });
  assert.ok(run({ WEBAPP_DEV_MOCK: 'true' }));
  assert.strictEqual(run({}), null);
  assert.strictEqual(run({ WEBAPP_DEV_MOCK: 'true', NODE_ENV: 'production' }), null);
  assert.strictEqual(run({ WEBAPP_DEV_MOCK: 'true', RENDER: 'true' }), null);
});
