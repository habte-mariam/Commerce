'use strict';
const { authenticate } = require('./auth');
const v = require('../utils/validate');
const { inline, btn } = require('../utils/keyboards');
const { orderText } = require('../utils/format');
const { logError } = require('../utils/log');

const fail = (status, code, details) => Object.assign(new Error(code), { status, code, details });
const publicProduct = ({ photoId, ...p }) => ({ ...p, hasPhoto: Boolean(photoId) });
const publicOrder = ({ token, receipt, ...o }) => ({ ...o, hasReceipt: Boolean(receipt) });

async function readJson(req) {
  let size = 0;
  const chunks = [];
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 16 * 1024) throw fail(413, 'TOO_LARGE');
    chunks.push(chunk);
  }
  try {
    const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (body && typeof body === 'object') return body;
  } catch {}
  throw fail(400, 'BAD_JSON');
}

function createApi({ store, config, ui, env = process.env }) {
  async function cart(userId) {
    const items = [];
    let totalCents = 0;
    for (const { productId, qty } of await store.getCart(userId)) {
      const product = await store.getProduct(productId);
      if (product) totalCents += product.priceCents * qty;
      items.push({ productId, qty, product: product && publicProduct(product) });
    }
    return { items, totalCents, currency: config.CURRENCY };
  }

  const routes = {
    'GET /api/products': async ({ query }) => {
      const page = Number(query.get('page')) || 0;
      const result = await store.listProducts({
        category: query.get('category') || undefined,
        search: v.clean(query.get('search')).slice(0, 60) || undefined,
        page: Math.max(0, Math.trunc(page)),
        pageSize: config.PAGE_SIZE,
      });
      return {
        ...result,
        items: result.items.map(publicProduct),
        categories: await store.listCategories(),
        paymentMethods: config.paymentMethods(),
      };
    },
    'GET /api/cart': ({ user }) => cart(user.id),
    'POST /api/cart': async ({ user, body }) => {
      const { action, productId, qty } = body;
      if (action === 'clear') await store.clearCart(user.id);
      else if (!Number.isSafeInteger(productId) || productId < 1) throw fail(400, 'BAD_PRODUCT');
      else if (action === 'add') await store.addToCart(user.id, productId);
      else if (action === 'remove') await store.setCartQty(user.id, productId, 0);
      else if (action === 'set' && Number.isInteger(qty)) await store.setCartQty(user.id, productId, qty);
      else throw fail(400, 'BAD_ACTION');
      return cart(user.id);
    },
    'POST /api/orders': async ({ user, body }) => {
      const input = {
        name: v.validateName(body.name),
        phone: v.normalizePhone(body.phone),
        address: v.validateAddress(body.address),
        paymentMethod: config.paymentMethods().find((m) => m === body.paymentMethod),
      };
      const bad = Object.keys(input).filter((key) => !input[key]);
      if (!/^[\w-]{8,64}$/.test(body.token || '')) bad.push('token');
      if (!Number.isSafeInteger(body.expectedTotalCents)) bad.push('expectedTotalCents');
      if (bad.length) throw fail(400, 'INVALID', { fields: bad });
      const { order, created } = await store.createOrder({
        ...input,
        note: v.validateNote(body.note) || '',
        expectedTotalCents: body.expectedTotalCents,
        token: `w:${user.id}:${body.token}`, // per user, so tokens can never collide
        userId: user.id,
        username: user.username,
      });
      if (created && ui) {
        ui.notifyAdmins({
          text: `🔔 <b>New order</b>\n\n${orderText(order, { admin: true })}`,
          keyboard: inline([[btn('Open order', `a:o:${order.id}`)]]),
        }).catch((error) => logError('Notify admins', error));
      }
      return { order: publicOrder(order), created };
    },
    'GET /api/orders': async ({ user, query }) => {
      const result = await store.listOrders({
        userId: user.id,
        page: Math.max(0, Math.trunc(Number(query.get('page')) || 0)),
        pageSize: config.PAGE_SIZE,
      });
      return { ...result, items: result.items.map(publicOrder) };
    },
  };

  return async function handle(req, res) {
    const headers = { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' };
    if (env.WEBAPP_URL && URL.canParse(env.WEBAPP_URL)) {
      headers['Access-Control-Allow-Origin'] = new URL(env.WEBAPP_URL).origin;
      headers['Access-Control-Allow-Headers'] = 'Authorization, Content-Type';
    }
    const send = (status, data) => {
      res.writeHead(status, headers);
      res.end(data ? JSON.stringify(data) : undefined);
    };
    try {
      if (req.method === 'OPTIONS') return send(204);
      const url = new URL(req.url, 'http://localhost');
      const route = routes[`${req.method} ${url.pathname}`];
      if (!route) return send(404, { error: 'NOT_FOUND' });
      const auth = authenticate(req, { botToken: config.BOT_TOKEN, adminIds: config.ADMIN_IDS, env });
      if (!auth) return send(401, { error: 'UNAUTHORIZED' });
      const body = req.method === 'POST' ? await readJson(req) : {};
      return send(200, await route({ ...auth, body, query: url.searchParams }));
    } catch (error) {
      if (error.status) return send(error.status, { error: error.code, details: error.details });
      if (error.name === 'ShopError') return send(409, { error: error.code, details: error.details });
      logError('API', error);
      return send(500, { error: 'SERVER_ERROR' });
    }
  };
}

module.exports = { createApi };
