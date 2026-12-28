'use strict';

// Fixed test settings. Tests always use a temporary JSON file, never your real data.
process.env.ADMIN_IDS = '1';
process.env.TELEBIRR_DETAILS = '0900000000 (Test Shop)';
process.env.BANK_DETAILS = '';
process.env.DATABASE_URL = '';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs/promises');
const os = require('os');
const path = require('path');
const config = require('../src/config');
const { createStore } = require('../src/db');
const { attach } = require('../src/bot');
const { normalizePhone, parsePrice } = require('../src/utils/validate');
const FakeBot = require('./fakeBot');

const ADMIN = 1;
const ALICE = 100;
const BOB = 200;

async function makeStore(t) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'commerce-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const store = createStore({ ...config, DATABASE_URL: '', DB_FILE: path.join(dir, 'db.json') });
  await store.init();
  return store;
}

async function shop(t, options = { dedupeMs: 0 }) {
  const store = await makeStore(t);
  t.after(() => store.close());
  const bot = new FakeBot();
  attach(bot, store, config, options);
  return { bot, store };
}

const product = (store, extra = {}) =>
  store.createProduct({ name: 'Coffee', priceCents: 25000, stock: 5, category: 'ቡና', ...extra });

async function checkout(bot, user, method) {
  await bot.say(user, '🛒 Cart');
  await bot.press(user, 'co:start');
  await bot.say(user, 'Abebe Kebede');
  await bot.say(user, '0912345678');
  await bot.say(user, 'Kebele 01, near the market');
  await bot.press(user, 'co:skip');
  await bot.press(user, `co:pay:${method}`);
}

test('validation', () => {
  assert.equal(normalizePhone('0912 345 678'), '+251912345678');
  assert.equal(normalizePhone('+251712345678'), '+251712345678');
  assert.equal(normalizePhone('12345'), null);
  assert.equal(normalizePhone('+25191234'), null);
  assert.equal(parsePrice('1,200.50'), 120050);
  assert.equal(parsePrice('1,5'), null);
  assert.equal(parsePrice('-3'), null);
});

test('admin adds, edits and deletes a product from inline menus', async (t) => {
  const { bot, store } = await shop(t);
  await bot.say(ADMIN, '/admin');
  await bot.press(ADMIN, 'a:add');
  await bot.say(ADMIN, 'Jebena');
  await bot.press(ADMIN, 'a:skip');
  await bot.say(ADMIN, 'free');
  assert.match(bot.last(ADMIN), /price above 0/);
  await bot.say(ADMIN, '450');
  await bot.say(ADMIN, '3');
  await bot.say(ADMIN, 'Kitchen');
  await bot.say(ADMIN, { photo: [{ file_id: 'small' }, { file_id: 'large' }] });
  await bot.press(ADMIN, 'a:save');

  let [saved] = (await store.listProducts()).items;
  assert.equal(saved.photoId, 'large');
  assert.equal(saved.priceCents, 45000);

  await bot.press(ADMIN, `a:pe:${saved.id}:stock`);
  await bot.say(ADMIN, '9');
  saved = await store.getProduct(saved.id);
  assert.equal(saved.stock, 9);

  await bot.press(ADMIN, `a:pd:${saved.id}`);
  await bot.press(ADMIN, `a:pdok:${saved.id}`);
  assert.equal(await store.getProduct(saved.id), null);
});

test('buy with Telebirr: cart, checkout, receipt, approval, delivery', async (t) => {
  const { bot, store } = await shop(t);
  const coffee = await product(store, { photoId: 'photo-1', description: 'Fresh <roasted>' });

  await bot.say(ALICE, '🛍 Catalog');
  await bot.press(ALICE, /^cat:p:(?!all)/);
  await bot.press(ALICE, new RegExp(`^p:${coffee.id}:`));
  await bot.press(ALICE, `c:add:${coffee.id}`);
  await bot.press(ALICE, `c:add:${coffee.id}`);
  await bot.press(ALICE, `c:add:${coffee.id}`);
  await bot.say(ALICE, '🛒 Cart');
  await bot.press(ALICE, `c:set:${coffee.id}:2`);
  assert.match(bot.last(ALICE), /Subtotal: 500\.00 ETB/);

  await bot.press(ALICE, 'co:start');
  await bot.say(ALICE, '1');
  assert.match(bot.last(ALICE), /full name/);
  await bot.say(ALICE, 'አበበ ከበደ');
  await bot.say(ALICE, '12345');
  assert.match(bot.last(ALICE), /not valid/);
  await bot.say(ALICE, { contact: { phone_number: '251912345678' } });
  await bot.say(ALICE, 'Kebele 01, near the market');
  await bot.say(ALICE, 'Call first');
  await bot.press(ALICE, 'co:pay:telebirr');
  const confirm = bot.buttons(ALICE).find((b) => b.callback_data.startsWith('co:confirm:'));
  await Promise.all([
    bot.raw(ALICE, confirm.callback_data, confirm.message),
    bot.raw(ALICE, confirm.callback_data, confirm.message),
  ]);

  const orders = (await store.listOrders()).items;
  assert.equal(orders.length, 1);
  const [order] = orders;
  assert.match(order.id, /^ORD-\d{6}-0001$/);
  assert.equal(order.phone, '+251912345678');
  assert.equal((await store.getProduct(coffee.id)).stock, 3);
  assert.deepEqual(await store.getCart(ALICE), []);
  assert.match(bot.last(ADMIN), /New order/);

  await bot.say(ALICE, { photo: [{ file_id: 'receipt', file_unique_id: 'u1' }] });
  assert.match(bot.last(ADMIN), /Receipt for/);
  const approve = bot.buttons(ADMIN).find((b) => b.callback_data === `a:rv:${order.id}:1:1`);
  await bot.press(ADMIN, `a:rv:${order.id}:1:1`);
  await bot.raw(ADMIN, approve.callback_data, approve.message);
  assert.equal(bot.toast(), 'Already handled.');
  assert.match(bot.last(ALICE), /Payment received/);

  await bot.say(ADMIN, '/admin');
  await bot.press(ADMIN, 'a:ol:pending:0');
  await bot.press(ADMIN, 'a:ol:confirmed:0');
  await bot.press(ADMIN, `a:o:${order.id}`);
  await bot.press(ADMIN, `a:st:${order.id}:delivered`);
  assert.match(bot.last(ALICE), /delivered/);

  const stats = await store.stats();
  assert.equal(stats.revenueCents, 50000);
  assert.equal(stats.byStatus.delivered, 1);
  await bot.press(ADMIN, 'a:menu');
  await bot.press(ADMIN, 'a:stats');
  assert.match(bot.last(ADMIN), /500\.00 ETB/);

  await bot.say(ALICE, '📦 My Orders');
  await bot.press(ALICE, `o:v:${order.id}`);
  assert.match(bot.last(ALICE), /Delivered/);
});

test('rejected receipt can be replaced; old approve button does nothing', async (t) => {
  const { bot, store } = await shop(t);
  const coffee = await product(store);
  await bot.raw(ALICE, `c:add:${coffee.id}`);
  await checkout(bot, ALICE, 'telebirr');
  await bot.press(ALICE, /^co:confirm:/);
  await bot.say(ALICE, { photo: [{ file_id: 'r1', file_unique_id: 'same' }] });
  const [order] = (await store.listOrders()).items;
  const oldApprove = bot.buttons(ADMIN).find((b) => b.callback_data === `a:rv:${order.id}:1:1`);

  await bot.press(ADMIN, `a:rv:${order.id}:1:0`);
  assert.equal((await store.getOrder(order.id)).paymentStatus, 'rejected');
  await bot.press(ALICE, `o:rc:${order.id}`);
  await bot.say(ALICE, { document: { file_id: 'r2', file_unique_id: 'other', mime_type: 'application/pdf' } });
  await bot.raw(ADMIN, oldApprove.callback_data, oldApprove.message);
  assert.equal((await store.getOrder(order.id)).paymentStatus, 'awaiting_review');

  // The same screenshot used on a second order is flagged.
  await bot.raw(BOB, `c:add:${coffee.id}`);
  await checkout(bot, BOB, 'telebirr');
  await bot.press(BOB, /^co:confirm:/);
  await bot.say(BOB, { photo: [{ file_id: 'r3', file_unique_id: 'other' }] });
  assert.match(bot.last(ADMIN), /already used/);
});

test('cancelling returns stock, and only the owner can do it', async (t) => {
  const { bot, store } = await shop(t);
  const coffee = await product(store, { stock: 2 });
  await bot.raw(ALICE, `c:add:${coffee.id}`);
  await checkout(bot, ALICE, 'cod');
  await bot.press(ALICE, /^co:confirm:/);
  const [order] = (await store.listOrders()).items;

  await bot.raw(BOB, `o:v:${order.id}`);
  assert.equal(bot.toast(), 'Order not found.');
  await bot.raw(BOB, `o:xok:${order.id}`);
  assert.equal((await store.getOrder(order.id)).status, 'pending');

  await bot.say(ALICE, '/myorders');
  await bot.press(ALICE, `o:v:${order.id}`);
  await bot.press(ALICE, `o:x:${order.id}`);
  await bot.press(ALICE, `o:xok:${order.id}`);
  await bot.raw(ALICE, `o:xok:${order.id}`);
  assert.equal((await store.getProduct(coffee.id)).stock, 2);
  await bot.say(ADMIN, `/setstatus ${order.id} delivered`);
  assert.equal((await store.getOrder(order.id)).status, 'cancelled');
});

test('out of stock and the last item', async (t) => {
  const { bot, store } = await shop(t);
  const gone = await product(store, { name: 'Gone', stock: 0 });
  await bot.raw(ALICE, `c:add:${gone.id}`);
  assert.match(bot.toast(), /out of stock/i);

  const last = await product(store, { name: 'Last one', stock: 1 });
  for (const user of [ALICE, BOB]) {
    await bot.raw(user, `c:add:${last.id}`);
    await checkout(bot, user, 'cod');
  }
  await bot.press(ALICE, /^co:confirm:/);
  await bot.press(BOB, /^co:confirm:/);
  assert.equal((await store.listOrders()).total, 1);
  assert.equal((await store.getProduct(last.id)).stock, 0);
  assert.match(bot.last(BOB), /Stock changed/);
});

test('a price change before confirming asks the customer to check again', async (t) => {
  const { bot, store } = await shop(t);
  const coffee = await product(store);
  await bot.raw(ALICE, `c:add:${coffee.id}`);
  await checkout(bot, ALICE, 'cod');
  await store.updateProduct(coffee.id, { priceCents: 30000 });
  await bot.press(ALICE, /^co:confirm:/);
  assert.equal((await store.listOrders()).total, 0);
  assert.match(bot.last(ALICE), /total changed/);
  await bot.press(ALICE, /^co:confirm:/);
  assert.equal((await store.listOrders()).items[0].totalCents, 30000);
});

test('non-admins cannot use admin commands or buttons', async (t) => {
  const { bot, store } = await shop(t);
  const coffee = await product(store);
  for (const command of ['/admin', '/orders', `/delproduct ${coffee.id}`, '/addproduct a | 1 | 1 | x']) {
    await bot.say(ALICE, command);
    assert.match(bot.last(ALICE), /Admins only/);
  }
  await bot.raw(ALICE, `a:pdok:${coffee.id}`);
  assert.match(bot.toast(), /Admins only/);
  assert.equal((await store.listProducts()).total, 1);
});

test('search, pagination and legacy commands', async (t) => {
  const { bot, store } = await shop(t);
  for (let i = 1; i <= 8; i += 1) await product(store, { name: `Item ${i}` });
  await bot.say(ADMIN, '/addproduct Honey 100% | 300 | 4 | Food | Gambela honey');
  await bot.say(ALICE, '/search item');
  assert.match(bot.last(ALICE), /8/);
  await bot.press(ALICE, 's:1');
  assert.ok(bot.buttons(ALICE).some((b) => b.text.includes('Item 8')));
  await bot.say(ALICE, '🔍 Search');
  await bot.say(ALICE, '100%');
  assert.match(bot.last(ALICE), />1</);
  await bot.say(ADMIN, '/delproduct 1');
  assert.equal((await store.listProducts()).total, 8);
});

test('a repeated tap is ignored, and junk input does not break anything', async (t) => {
  const { bot, store } = await shop(t, { dedupeMs: 800 });
  const coffee = await product(store);
  await bot.say(ALICE, `/search Coffee`);
  await bot.press(ALICE, new RegExp(`^p:${coffee.id}:`));
  const add = bot.buttons(ALICE).find((b) => b.callback_data === `c:add:${coffee.id}`);
  await Promise.all([1, 2, 3].map(() => bot.raw(ALICE, add.callback_data, add.message)));
  assert.equal((await store.getCart(ALICE))[0].qty, 1);

  for (const data of ['', 'zzz', 'c:add:abc', 'co:confirm:nope', 'p:999999:all:0', 'o:v:none', 'cat:p:ffffffff:9']) {
    await bot.raw(BOB, data);
  }
  await bot.say(BOB, { sticker: {} });
  await bot.say(BOB, 'x'.repeat(4000));
  await bot.say(BOB, '/nonsense');
  assert.match(bot.last(BOB), /How to shop/);
});

test('an old data file is converted and backed up', async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'commerce-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'commerce.json');
  await fs.writeFile(
    file,
    JSON.stringify({
      products: [{ id: 3, title: 'Old', price: '120', quantity: 2 }],
      orders: [{ id: 7, chatId: 100, productId: 3, name: 'A', phone: '1', address: 'B', status: 'completed' }],
    })
  );
  const store = createStore({ ...config, DATABASE_URL: '', DB_FILE: file });
  await store.init();
  assert.equal((await store.getProduct(3)).priceCents, 12000);
  assert.equal((await store.getOrder('7')).status, 'delivered');
  assert.equal((await store.createProduct({ name: 'New', priceCents: 1, stock: 1, category: 'x' })).id, 4);
  assert.ok((await fs.readdir(dir)).some((name) => name.includes('.backup-')));
});

test('two buyers racing for the last item: exactly one gets it', async (t) => {
  const { store } = await shop(t);
  const last = await product(store, { stock: 1 });
  await store.addToCart(ALICE, last.id);
  await store.addToCart(BOB, last.id);
  const input = (userId) => ({
    userId, token: `t${userId}`, name: 'A B', phone: '+251912345678',
    address: 'Kebele 01', paymentMethod: 'cod',
  });
  const results = await Promise.allSettled([store.createOrder(input(ALICE)), store.createOrder(input(BOB))]);
  assert.deepEqual(results.map((r) => r.status).sort(), ['fulfilled', 'rejected']);
  assert.equal((await store.getProduct(last.id)).stock, 0);
});

test('forged quantities are refused and a failed tap does not swallow the next one', async (t) => {
  const { bot, store } = await shop(t);
  const coffee = await product(store);
  await bot.raw(ALICE, `c:add:${coffee.id}`);
  await bot.raw(ALICE, `c:set:${coffee.id}:1.5`);
  assert.deepEqual(await store.getCart(ALICE), []);
  await Promise.all([bot.raw(ADMIN, 'a:rv:nope:1:1'), bot.raw(ADMIN, 'a:menu')]);
  assert.match(bot.last(ADMIN), /Admin panel/);
});
