'use strict';
const test = require('node:test');
const assert = require('node:assert');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const fs = require('node:fs');
const JsonStore = require('../src/db/jsonStore');
const config = require('../src/config');
const { createApi } = require('../src/webapp/api');

test('auth guard, checkout, idempotency and order privacy', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'api-'));
  const store = new JsonStore(path.join(dir, 'db.json'), config);
  await store.init();
  const { id } = await store.createProduct({ name: 'Coffee', priceCents: 500, stock: 2, category: 'Food' });
  const api = createApi({ store, config: { ...config, BOT_TOKEN: 'x' }, env: { WEBAPP_DEV_MOCK: 'true' } });
  const server = http.createServer(api);
  await new Promise((done) => server.listen(0, done));
  t.after(async () => {
    server.close();
    await store.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const call = async (url, user, body) => {
    const res = await fetch(`http://127.0.0.1:${server.address().port}${url}`, {
      method: body ? 'POST' : 'GET',
      headers: user ? { authorization: `dev ${user}` } : {},
      body: body && JSON.stringify(body),
    });
    return { status: res.status, data: await res.json() };
  };

  assert.strictEqual((await call('/api/orders')).status, 401);
  await call('/api/cart', 1, { action: 'add', productId: id });
  const order = { token: 'abcdefgh', name: 'Abebe', phone: '0911223344', address: 'Bole, Addis', paymentMethod: 'cod' };
  const stale = await call('/api/orders', 1, { ...order, expectedTotalCents: 1 });
  assert.strictEqual(stale.data.error, 'PRICE_CHANGED');
  const first = await call('/api/orders', 1, { ...order, expectedTotalCents: 500 });
  assert.strictEqual(first.data.created, true);
  const again = await call('/api/orders', 1, { ...order, expectedTotalCents: 500 });
  assert.strictEqual(again.data.created, false);
  assert.strictEqual((await store.getProduct(id)).stock, 1);
  assert.strictEqual((await call('/api/orders', 2)).data.items.length, 0);
  assert.strictEqual((await call('/api/admin/orders', 2)).status, 403);
  assert.strictEqual((await call(`/api/admin/orders/${first.data.order.id}/status`, 2, { status: 'cancelled' })).status, 403);
});
