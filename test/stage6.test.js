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

test('receipt upload, review and delivery', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'receipt-'));
  const store = new JsonStore(path.join(dir, 'db.json'), config);
  await store.init();
  const { id } = await store.createProduct({ name: 'Shoe', priceCents: 100, stock: 1, category: 'Shoes' });
  await store.addToCart(2, id);
  const { order } = await store.createOrder({
    token: 't', userId: 2, name: 'Abebe', phone: '+251911223344', address: 'Bole, Addis',
    note: '', paymentMethod: 'telebirr', expectedTotalCents: 100,
  });
  const bot = { sendPhoto: async () => ({ photo: [{ file_id: 'f', file_unique_id: 'u' }] }) };
  const ui = { safeSend: async () => {}, sendFile: async () => {} };
  const api = createApi({ store, bot, ui, config: { ...config, BOT_TOKEN: 'x', ADMIN_IDS: [1] }, env: { WEBAPP_DEV_MOCK: 'true' } });
  const server = http.createServer(api);
  await new Promise((done) => server.listen(0, done));
  t.after(async () => {
    server.close();
    await store.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const post = async (url, user, body) => {
    const res = await fetch(`http://127.0.0.1:${server.address().port}${url}`, { method: 'POST', headers: { authorization: `dev ${user}` }, body });
    return { status: res.status, data: await res.json() };
  };
  const jpeg = Buffer.from('ffd8ffe000104a464946', 'hex');

  assert.strictEqual((await post(`/api/orders/${order.id}/receipt`, 3, jpeg)).status, 404);
  const sent = await post(`/api/orders/${order.id}/receipt`, 2, jpeg);
  assert.strictEqual(sent.data.paymentStatus, 'awaiting_review');
  const review = await post(`/api/admin/orders/${order.id}/review`, 1, JSON.stringify({ approve: true, rev: sent.data.receiptRev }));
  assert.strictEqual(review.data.status, 'confirmed');
  const done = await post(`/api/admin/orders/${order.id}/status`, 1, JSON.stringify({ status: 'delivered' }));
  assert.strictEqual(done.data.status, 'delivered');
});
