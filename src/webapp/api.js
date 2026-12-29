'use strict';
const { authenticate } = require('./auth');
const v = require('../utils/validate');
const { inline, btn } = require('../utils/keyboards');
const { orderText } = require('../utils/format');
const admin = require('../handlers/admin');
const { announceReceipt } = require('../handlers/myOrders');
const { canUploadReceipt, STATUSES } = require('../db/rules');
const { logError } = require('../utils/log');

const fail = (status, code, details) => Object.assign(new Error(code), { status, code, details });
const MAX_PHOTOS = 5;
// The bot's /admin only changes photoId, so a gallery that no longer starts with it is out of date.
const photoIds = ({ photoId, photos }) => (photoId && photos?.[0] === photoId ? photos : [photoId].filter(Boolean));
const publicProduct = (product) => {
  const { photoId, photos, ...rest } = product;
  const urls = photoIds(product).map((id, n) => `/api/photo/${product.id}?n=${n}&v=${id.slice(-8)}`);
  return { ...rest, hasPhoto: urls.length > 0, photo: urls[0] || null, photos: urls };
};
const publicOrder = ({ token, receipt, ...o }) => ({ ...o, hasReceipt: Boolean(receipt) });

async function readBody(req, limit) {
  let size = 0;
  const chunks = [];
  // Read to the end even when too large: stopping early drops the connection before the 413 arrives.
  for await (const chunk of req) {
    size += chunk.length;
    if (size <= limit) chunks.push(chunk);
  }
  if (size > limit) throw fail(413, 'TOO_LARGE');
  return Buffer.concat(chunks);
}

async function readJson(req) {
  try {
    const body = JSON.parse((await readBody(req, 16 * 1024)).toString('utf8'));
    if (body && typeof body === 'object') return body;
  } catch (error) {
    if (error.status) throw error;
  }
  throw fail(400, 'BAD_JSON');
}

function normalizePrice(value) {
  const text = String(value ?? '').trim();
  const short = text.match(/^(\d+(?:\.\d+)?)\s*k$/i);
  return short ? (Number(short[1]) * 1000).toFixed(2) : text;
}

async function readImage(req) {
  const data = await readBody(req, 5 * 1024 * 1024);
  // Trust the file's first bytes, not the Content-Type the phone reports.
  const hex = data.subarray(0, 4).toString('hex');
  const type = hex.startsWith('ffd8ff') ? 'image/jpeg' : hex === '89504e47' ? 'image/png' : null;
  if (!type) throw fail(400, 'BAD_FILE');
  return { type, data };
}

async function sendToTelegram(bot, chatId, { type, data }, caption) {
  try {
    const sent = await bot.sendPhoto(chatId, data, { caption }, { filename: type === 'image/png' ? 'image.png' : 'image.jpg', contentType: type });
    return sent.photo[sent.photo.length - 1];
  } catch (error) {
    logError('sendPhoto', error);
    const status = error.response?.statusCode;
    if (status === 413) throw fail(413, 'TOO_LARGE');
    if (status === 403) throw fail(400, 'BOT_BLOCKED');
    if (status === 400) throw fail(400, 'TELEGRAM_REJECTED', { reason: error.response.body?.description });
    throw fail(502, 'TELEGRAM_UNAVAILABLE');
  }
}

function productInput(body) {
  const data = {
    name: v.validateProductName(body.name),
    priceCents: v.parsePrice(normalizePrice(body.price)),
    stock: v.parseStock(body.stock),
    category: v.validateCategory(body.category),
  };
  const bad = Object.keys(data).filter((key) => data[key] === null);
  if (bad.length) throw fail(400, 'INVALID', { fields: bad });
  return { ...data, description: String(body.description || '').trim().slice(0, 600) };
}

async function sendImage(bot, res, fileId, cache) {
  const file = fileId && (await fetch(await bot.getFileLink(fileId)));
  if (!file?.ok) throw fail(404, 'NOT_FOUND');
  const data = Buffer.from(await file.arrayBuffer());
  const type = data.subarray(0, 4).toString() === '%PDF' ? 'application/pdf' : 'image/jpeg';
  res.writeHead(200, { 'Content-Type': type, 'Cache-Control': cache });
  res.end(data);
}

function createApi({ store, config, ui, bot, env = process.env }) {
  const app = { store, config, ui };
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
        paymentDetails: config.PAYMENT_DETAILS,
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

  const listPage = async (query, filter) => {
    const page = Math.max(0, Math.trunc(Number(query.get('page')) || 0));
    const result = await store.listOrders({ ...filter, page, pageSize: config.PAGE_SIZE });
    return { ...result, items: result.items.map(publicOrder) };
  };

  Object.assign(routes, {
    'GET /api/me': ({ isAdmin }) => ({ isAdmin }),
    'GET /api/admin/orders': ({ query }) =>
      listPage(query, { status: STATUSES.find((s) => s === query.get('status')) }),
    'POST /api/admin/products': async ({ body }) => {
      const data = productInput(body);
      const product = body.id ? await store.updateProduct(body.id, data) : await store.createProduct(data);
      if (!product) throw fail(404, 'NOT_FOUND');
      return publicProduct(product);
    },
  });

  async function uploadReceipt(req, user, id) {
    const order = await store.getOrder(id);
    if (!order || order.userId !== user.id) throw fail(404, 'NOT_FOUND');
    if (!canUploadReceipt(order)) throw fail(409, 'NOT_ALLOWED');
    const { type, data: image } = await readImage(req);
    // Sending the image to the customer's chat gives us a Telegram file_id to store.
    const photo = await sendToTelegram(bot, user.id, await readImage(req), `Receipt for ${order.id}`);
    const receipt = { fileId: photo.file_id, uniqueId: photo.file_unique_id, type: 'photo' };
    const result = await store.attachReceipt(id, user.id, receipt);
    await announceReceipt(app, result.order, receipt, result.duplicateOf);
    return publicOrder(result.order);
  }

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
      const photo = req.method === 'GET' && url.pathname.match(/^\/api\/photo\/(\d+)$/);
      if (photo) {
        const product = await store.getProduct(Number(photo[1]));
        const n = Number(url.searchParams.get('n')) || 0;
        return await sendImage(bot, res, product && photoIds(product)[n], 'public, max-age=300');
      }
      const [, adminPath, id, verb] = url.pathname.match(/^\/api\/(admin\/)?orders\/([\w-]+)\/(receipt|status|review)$/) || [];
      const route = id || routes[`${req.method} ${url.pathname}`];
      if (!route && !url.pathname.endsWith('/photo')) return send(404, { error: 'NOT_FOUND' });
      const auth = authenticate(req, { botToken: config.BOT_TOKEN, adminIds: config.ADMIN_IDS, env });
      if (!auth) return send(401, { error: 'UNAUTHORIZED' });
      const upload = req.method === 'POST' && url.pathname.match(/^\/api\/admin\/products\/(\d+)\/photo$/);
      if (upload) {
        if (!auth.isAdmin) return send(403, { error: 'FORBIDDEN' });
        const product = await store.getProduct(Number(upload[1]));
        if (!product) return send(404, { error: 'NOT_FOUND' });
        const current = url.searchParams.has('replace') ? [] : photoIds(product);
        if (current.length >= MAX_PHOTOS) throw fail(400, 'TOO_MANY_PHOTOS');
        const { file_id: fileId } = await sendToTelegram(bot, auth.user.id, await readImage(req), `Photo for ${product.name}`);
        const photos = [...current, fileId];
        return send(200, publicProduct(await store.updateProduct(product.id, { photoId: photos[0], photos })));
      }
      if (!route) return send(404, { error: 'NOT_FOUND' });
      if ((adminPath || url.pathname.startsWith('/api/admin/')) && !auth.isAdmin) return send(403, { error: 'FORBIDDEN' });
      if (id && !adminPath && verb === 'receipt' && req.method === 'POST') {
        return send(200, await uploadReceipt(req, auth.user, id));
      }
      if (id) {
        if (!adminPath) return send(404, { error: 'NOT_FOUND' });
        const order = await store.getOrder(id);
        if (!order) return send(404, { error: 'NOT_FOUND' });
        if (req.method === 'GET' && verb === 'receipt') return await sendImage(bot, res, order.receipt?.fileId, 'no-store');
        if (req.method !== 'POST') return send(404, { error: 'NOT_FOUND' });
        const input = await readJson(req);
        if (verb === 'status' && ['confirmed', 'delivered', 'cancelled'].includes(input.status)) {
          await admin.changeStatus(app, id, input.status);
        } else if (verb === 'review' && typeof input.approve === 'boolean') {
          const result = await store.reviewPayment(id, input.approve, input.rev);
          if (!result.changed) return send(409, { error: 'STALE' });
          await admin.notifyReview(app, result.order, input.approve);
        } else return send(400, { error: 'BAD_ACTION' });
        return send(200, publicOrder(await store.getOrder(id)));
      }
      const body = req.method === 'POST' ? await readJson(req) : {};
      return send(200, await route({ ...auth, body, query: url.searchParams }));
    } catch (error) {
      if (error.status) return send(error.status, { error: error.code, details: error.details });
      if (error.name === 'ShopError') return send(409, { error: error.code, details: error.details });
      logError(`API ${req.method} ${String(req.url).split('?')[0]}`, error);
      return send(500, { error: 'SERVER_ERROR' });
    }
  };
}

module.exports = { createApi, normalizePrice };
