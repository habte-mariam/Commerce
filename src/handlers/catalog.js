'use strict';

const { categoryKey } = require('../db/rules');
const { btn, inline, chunk, pager } = require('../utils/keyboards');
const { esc, money, truncate, productText } = require('../utils/format');
const { clean } = require('../utils/validate');

/** Last search per user, used by the result page buttons. */
const searches = new Map();

async function categories(app, target) {
  const list = await app.store.listCategories();
  if (!list.length) {
    return app.ui.show(target, { text: 'The shop has no products yet. Please check back soon.' });
  }
  const buttons = list.map((c) => btn(`${c.name} (${c.count})`, `cat:p:${categoryKey(c.name)}:0`));
  return app.ui.show(target, {
    text: '🛍 <b>Choose a category</b>',
    keyboard: inline([...chunk(buttons, 2), [btn('📚 All products', 'cat:p:all:0')]]),
  });
}

const productRows = (items, key, page) =>
  items.map((p) => {
    const label = `${truncate(p.name, 28)} · ${money(p.priceCents)}`;
    return [btn(p.stock > 0 ? label : `❌ Out of stock · ${label}`, `p:${p.id}:${key}:${page}`)];
  });

async function products(app, target, key, page) {
  let category;
  if (key !== 'all') {
    const list = await app.store.listCategories();
    category = list.find((c) => categoryKey(c.name) === key)?.name;
    if (!category) return categories(app, target);
  }
  const result = await app.store.listProducts({ category, page, pageSize: app.config.PAGE_SIZE });
  return app.ui.show(target, {
    text: `<b>${esc(category || 'All products')}</b> — ${result.total} item(s)`,
    keyboard: inline([
      ...productRows(result.items, key, result.page),
      pager(result.page, result.pages, (p) => `cat:p:${key}:${p}`),
      [btn('⬅️ Categories', 'cat:list'), btn('🛒 Cart', 'c:view')],
    ]),
  });
}

/** `key` is a category key, "all", or "s" when opened from search results. */
async function detail(app, target, id, key, page) {
  const product = await app.store.getProduct(id);
  if (!product) return 'This product is no longer available.';
  const back = key === 's' ? `s:${page}` : `cat:p:${key}:${page}`;
  await app.ui.show(target, {
    text: productText(product),
    photoId: product.photoId,
    keyboard: inline([
      product.stock > 0 ? [btn('➕ Add to cart', `c:add:${product.id}`)] : [btn('🚫 Out of stock', 'oos')],
      [btn('⬅️ Back', back), btn('🛒 Cart', 'c:view')],
    ]),
  });
  return undefined;
}

async function askSearch(app, userId, target) {
  await app.store.setSession(userId, { flow: 'search' });
  return app.ui.send(target.chatId, { text: '🔍 What are you looking for? Type a name or word.' });
}

async function results(app, userId, target, page) {
  const query = searches.get(userId);
  if (!query) return askSearch(app, userId, target);
  const result = await app.store.listProducts({ search: query, page, pageSize: app.config.PAGE_SIZE });
  return app.ui.show(target, {
    text: result.total
      ? `🔍 <b>${result.total}</b> result(s) for “${esc(query)}”`
      : `Nothing found for “${esc(query)}”. Try another word with 🔍 Search.`,
    keyboard: inline([
      ...productRows(result.items, 's', result.page),
      pager(result.page, result.pages, (p) => `s:${p}`),
      [btn('🛍 Categories', 'cat:list')],
    ]),
  });
}

async function search(app, userId, target, text) {
  const query = clean(text).slice(0, 50);
  if (!query) return askSearch(app, userId, target);
  searches.set(userId, query);
  await app.store.clearSession(userId);
  return results(app, userId, target, 0);
}

module.exports = { categories, products, detail, askSearch, search, results };
