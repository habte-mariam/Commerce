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

test('multi-photo upload and clear upload errors', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'photo-'));
  const store = new JsonStore(path.join(dir, 'db.json'), config);
  await store.init();
  const { id } = await store.createProduct({ name: 'Shoe', priceCents: 100, stock: 1, category: 'Shoes' });
  let sent = 0;
  let reject = false;
  const bot = {
    sendPhoto: async () => {
      if (reject) throw Object.assign(new Error('x'), { response: { statusCode: 400, body: { description: 'bad size' } } });
      sent += 1;
      return { photo: [{ file_id: `file-${sent}` }] };
    },
  };
  const api = createApi({ store, bot, config: { ...config, BOT_TOKEN: 'x', ADMIN_IDS: [1] }, env: { WEBAPP_DEV_MOCK: 'true' } });
  const server = http.createServer(api);
  await new Promise((done) => server.listen(0, done));
  t.after(async () => {
    server.close();
    await store.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const upload = async (body, query = '') => {
    const res = await fetch(`http://127.0.0.1:${server.address().port}/api/admin/products/${id}/photo${query}`, {
      method: 'POST', headers: { authorization: 'dev 1' }, body,
    });
    return { status: res.status, data: await res.json() };
  };
  const jpeg = Buffer.from('ffd8ffe000104a464946', 'hex');

  await upload(jpeg);
  assert.strictEqual((await upload(jpeg)).data.photos.length, 2);
  assert.strictEqual((await upload(jpeg, '?replace=1')).data.photos.length, 1);
  assert.strictEqual((await upload(Buffer.from('not a photo'))).status, 400);
  assert.strictEqual((await upload(Buffer.alloc(6 * 1024 * 1024))).status, 413);
  reject = true;
  const failed = await upload(jpeg);
  assert.strictEqual(failed.status, 400);
  assert.strictEqual(failed.data.details.reason, 'bad size');
});
