'use strict';

/** Add, edit and delete products with inline menus and photo upload. */

const { categoryKey } = require('../db/rules');
const { btn, inline, chunk, pager } = require('../utils/keyboards');
const { esc, money, truncate, productText } = require('../utils/format');
const validate = require('../utils/validate');

const ADD_STEPS = ['name', 'description', 'price', 'stock', 'category', 'photo', 'confirm'];

/** How each field is asked for and checked. `key` is the product property. */
const FIELDS = {
  name: { key: 'name', ask: 'Product name?', parse: (m) => validate.validateProductName(m.text), error: 'Use 2–60 characters.' },
  description: { key: 'description', ask: 'Description?', parse: (m) => validate.validateDescription(m.text), error: 'Use 1–600 characters.', empty: '' },
  price: { key: 'priceCents', ask: 'Price? (numbers only, e.g. 250 or 1,200.50)', parse: (m) => validate.parsePrice(m.text), error: 'Enter a price above 0, e.g. 250.' },
  stock: { key: 'stock', ask: 'How many in stock?', parse: (m) => validate.parseStock(m.text), error: 'Enter a whole number, 0 or more.' },
  category: { key: 'category', ask: 'Category? Tap one or type a new one.', parse: (m) => validate.validateCategory(m.text), error: 'Use 1–30 characters.' },
  photo: { key: 'photoId', ask: 'Send a product photo.', parse: (m) => m.photo?.[m.photo.length - 1]?.file_id ?? null, error: 'Send it as a photo, not as a file.', empty: null },
};

async function prompt(app, chatId, field, editing) {
  const spec = FIELDS[field];
  const rows = [];
  if (field === 'category') {
    const list = await app.store.listCategories();
    rows.push(...chunk(list.slice(0, 20).map((c) => btn(c.name, `a:cat:${categoryKey(c.name)}`)), 2));
  }
  if (spec.empty !== undefined) rows.push([btn(editing ? '🗑 Remove current' : 'Skip', 'a:skip')]);
  rows.push([btn('✖️ Cancel', 'a:abort')]);
  return app.ui.send(chatId, { text: spec.ask, keyboard: inline(rows) });
}

async function list(app, target, page = 0) {
  const result = await app.store.listProducts({ page, pageSize: app.config.PAGE_SIZE });
  return app.ui.show(target, {
    text: `📦 <b>Products</b> (${result.total})`,
    keyboard: inline([
      ...result.items.map((p) => [
        btn(`#${p.id} ${truncate(p.name, 22)} · ${money(p.priceCents)} · ${p.stock} left`, `a:p:${p.id}`),
      ]),
      pager(result.page, result.pages, (p) => `a:pl:${p}`),
      [btn('➕ Add product', 'a:add'), btn('⬅️ Menu', 'a:menu')],
    ]),
  });
}

async function detail(app, target, id) {
  const product = await app.store.getProduct(id);
  if (!product) return 'Product not found.';
  const edit = (label, field) => btn(label, `a:pe:${product.id}:${field}`);
  await app.ui.show(target, {
    text: `${productText(product)}\n\n<i>Product #${product.id}</i>`,
    photoId: product.photoId,
    keyboard: inline([
      [edit('✏️ Name', 'name'), edit('✏️ Description', 'description')],
      [edit('💵 Price', 'price'), edit('🔢 Stock', 'stock')],
      [edit('🏷 Category', 'category'), edit('🖼 Photo', 'photo')],
      [btn('🗑 Delete', `a:pd:${product.id}`), btn('⬅️ Products', 'a:pl:0')],
    ]),
  });
  return undefined;
}

async function startAdd(app, userId, chatId) {
  await app.store.setSession(userId, { flow: 'admin_add', step: 'name', draft: {} });
  return prompt(app, chatId, 'name');
}

async function startEdit(app, userId, target, id, field) {
  if (!Object.hasOwn(FIELDS, field) || !(await app.store.getProduct(id))) return 'Product not found.';
  await app.store.setSession(userId, { flow: 'admin_edit', step: field, productId: Number(id) });
  await prompt(app, target.chatId, field, true);
  return undefined;
}

/** Stores an accepted value: saves an edit, or moves the add wizard forward. */
async function accept(app, userId, chatId, session, value) {
  const field = session.step;
  if (session.flow === 'admin_edit') {
    const updated = await app.store.updateProduct(session.productId, { [FIELDS[field].key]: value });
    await app.store.clearSession(userId);
    if (!updated) return app.ui.send(chatId, { text: 'That product no longer exists.' });
    return detail(app, { chatId }, session.productId);
  }

  session.draft[FIELDS[field].key] = value;
  session.step = ADD_STEPS[ADD_STEPS.indexOf(field) + 1];
  await app.store.setSession(userId, session);
  if (session.step !== 'confirm') return prompt(app, chatId, session.step);

  return app.ui.send(chatId, {
    text: `<b>Save this product?</b>\n\n${productText(session.draft)}`,
    photoId: session.draft.photoId,
    keyboard: inline([[btn('✅ Save', 'a:save'), btn('✖️ Cancel', 'a:abort')]]),
  });
}

async function onMessage(app, msg, session) {
  const spec = FIELDS[session.step];
  if (!spec) return app.ui.send(msg.chat.id, { text: 'Tap Save or Cancel above.' });
  const value = spec.parse(msg);
  if (value === null || value === undefined) return app.ui.send(msg.chat.id, { text: spec.error });
  return accept(app, msg.from.id, msg.chat.id, session, value);
}

const isProductFlow = (session) => session?.flow === 'admin_add' || session?.flow === 'admin_edit';

async function pickCategory(app, userId, target, key) {
  const session = await app.store.getSession(userId);
  if (!isProductFlow(session) || session.step !== 'category') return 'That step is over.';
  const found = (await app.store.listCategories()).find((c) => categoryKey(c.name) === key);
  if (!found) return 'Category not found. Type it instead.';
  await app.ui.removeButtons(target);
  await accept(app, userId, target.chatId, session, found.name);
  return undefined;
}

async function skip(app, userId, target) {
  const session = await app.store.getSession(userId);
  const spec = isProductFlow(session) ? FIELDS[session.step] : null;
  if (!spec || spec.empty === undefined) return 'Nothing to skip.';
  await app.ui.removeButtons(target);
  await accept(app, userId, target.chatId, session, spec.empty);
  return undefined;
}

async function save(app, userId, target) {
  const session = await app.store.getSession(userId);
  if (session?.flow !== 'admin_add' || session.step !== 'confirm') return 'Already saved or cancelled.';
  await app.store.clearSession(userId);
  const product = await app.store.createProduct(session.draft);
  await app.ui.removeButtons(target);
  await detail(app, { chatId: target.chatId }, product.id);
  return 'Product saved ✅';
}

async function abort(app, userId, target) {
  await app.store.clearSession(userId);
  await app.ui.removeButtons(target);
  return 'Cancelled.';
}

async function askDelete(app, target, id) {
  const product = await app.store.getProduct(id);
  if (!product) return 'Product not found.';
  await app.ui.show(target, {
    text: `Delete <b>${esc(product.name)}</b>? Old orders keep their record.`,
    keyboard: inline([[btn('Yes, delete', `a:pdok:${product.id}`), btn('No', `a:p:${product.id}`)]]),
  });
  return undefined;
}

async function remove(app, target, id) {
  const deleted = await app.store.deleteProduct(id);
  await list(app, target, 0);
  return deleted ? 'Deleted.' : 'Already deleted.';
}

/** /addproduct name | price | stock | category | description  (no arguments opens the wizard) */
async function addCommand(app, userId, chatId, args) {
  if (!args.trim()) return startAdd(app, userId, chatId);
  const [name, price, stock, category, ...rest] = args.split('|').map((part) => part.trim());
  const data = {
    name: validate.validateProductName(name),
    priceCents: validate.parsePrice(price),
    stock: validate.parseStock(stock),
    category: validate.validateCategory(category),
    description: validate.validateDescription(rest.join('|')) || '',
  };
  if (!data.name || data.priceCents === null || data.stock === null || !data.category) {
    return app.ui.send(chatId, {
      text: 'Usage: <code>/addproduct name | price | stock | category | description</code>\nOr send /addproduct alone for step-by-step.',
    });
  }
  const product = await app.store.createProduct(data);
  return detail(app, { chatId }, product.id);
}

async function deleteCommand(app, chatId, args) {
  const id = Number(args.trim().replace('#', ''));
  if (!Number.isInteger(id) || id <= 0 || id > 2147483647) {
    return app.ui.send(chatId, { text: 'Usage: <code>/delproduct ID</code>' });
  }
  const deleted = await app.store.deleteProduct(id);
  return app.ui.send(chatId, { text: deleted ? `🗑 Product #${id} deleted.` : 'Product not found.' });
}

module.exports = {
  list,
  detail,
  startAdd,
  startEdit,
  onMessage,
  pickCategory,
  skip,
  save,
  abort,
  askDelete,
  remove,
  addCommand,
  deleteCommand,
};
