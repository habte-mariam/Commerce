'use strict';

const { btn, inline } = require('../utils/keyboards');
const { esc, money, truncate } = require('../utils/format');

async function loadCart(app, userId) {
  const lines = await app.store.getCart(userId);
  const items = [];
  for (const line of lines) {
    const product = await app.store.getProduct(line.productId);
    if (product) items.push({ product, qty: line.qty });
  }
  const totalCents = items.reduce((sum, i) => sum + i.product.priceCents * i.qty, 0);
  return { items, totalCents };
}

async function view(app, userId, target, notice = '') {
  const cart = await loadCart(app, userId);
  const head = notice ? `${notice}\n\n` : '';
  if (!cart.items.length) {
    return app.ui.show(target, {
      text: `${head}🛒 Your cart is empty.`,
      keyboard: inline([[btn('🛍 Browse products', 'cat:list')]]),
    });
  }

  const lines = cart.items.map(({ product, qty }, index) => {
    let warning = '';
    if (product.stock === 0) warning = '\n   ⚠️ Out of stock — please remove';
    else if (qty > product.stock) warning = `\n   ⚠️ Only ${product.stock} left`;
    return `${index + 1}. ${esc(truncate(product.name, 40))}\n   ${qty} × ${money(product.priceCents)} = ${money(qty * product.priceCents)}${warning}`;
  });

  // Buttons carry the target quantity, so a repeated tap cannot change it twice.
  const rows = cart.items.map(({ product, qty }, index) => [
    btn(`➖ ${index + 1}`, `c:set:${product.id}:${qty - 1}`),
    btn(`${qty} pcs`, 'noop'),
    btn('➕', `c:set:${product.id}:${qty + 1}`),
    btn('🗑', `c:set:${product.id}:0`),
  ]);

  return app.ui.show(target, {
    text: `${head}🛒 <b>Your cart</b>\n\n${lines.join('\n')}\n\n<b>Subtotal: ${money(cart.totalCents)}</b>`,
    keyboard: inline([
      ...rows,
      [btn('🧹 Clear cart', 'c:clear'), btn('✅ Checkout', 'co:start')],
      [btn('🛍 Continue shopping', 'cat:list')],
    ]),
  });
}

async function add(app, userId, productId) {
  const { qty, limited } = await app.store.addToCart(userId, productId);
  return limited ? `That is all we have: ${qty} in your cart.` : `Added. ${qty} in your cart.`;
}

async function setQty(app, userId, target, productId, wanted) {
  const { qty, limited, missing } = await app.store.setCartQty(userId, productId, wanted);
  await view(app, userId, target);
  if (missing) return 'That item is no longer in your cart.';
  if (limited) return qty ? `Only ${qty} available.` : 'Out of stock, removed.';
  return undefined;
}

function askClear(app, target) {
  return app.ui.show(target, {
    text: 'Remove everything from your cart?',
    keyboard: inline([[btn('Yes, clear', 'c:clearok'), btn('No', 'c:view')]]),
  });
}

async function clear(app, userId, target) {
  await app.store.clearCart(userId);
  return view(app, userId, target);
}

module.exports = { loadCart, view, add, setQty, askClear, clear };
