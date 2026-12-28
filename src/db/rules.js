'use strict';

/** Business rules shared by every storage driver, so JSON and PostgreSQL behave the same. */

const crypto = require('crypto');

const STATUSES = ['pending', 'confirmed', 'delivered', 'cancelled'];
const TRANSITIONS = {
  pending: ['confirmed', 'cancelled'],
  confirmed: ['delivered', 'cancelled'],
  delivered: [],
  cancelled: [],
};
const MAX_QTY = 99;
const MAX_CART_LINES = 20;

class ShopError extends Error {
  constructor(code, details = {}) {
    super(code);
    this.name = 'ShopError';
    this.code = code;
    this.details = details;
  }
}

/** Quantity from a button tap: whole, not negative, never above stock. */
const clampQty = (wanted, stock) =>
  Number.isInteger(wanted) ? Math.max(0, Math.min(wanted, stock, MAX_QTY)) : 0;

/** Short, stable id for a category, so long or Amharic names fit in callback data. */
const categoryKey = (name) => crypto.createHash('sha1').update(name).digest('hex').slice(0, 8);

function formatOrderId(seq, date, timeZone) {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone,
    year: '2-digit',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);
  const get = (type) => parts.find((part) => part.type === type).value;
  return `ORD-${get('year')}${get('month')}${get('day')}-${String(seq).padStart(4, '0')}`;
}

/** lines: [{ product, qty }] */
function buildOrderItems(lines, expectedTotalCents) {
  if (!lines.length) throw new ShopError('EMPTY_CART');
  const items = lines.map(({ product, qty }) => {
    if (!product || !product.active) throw new ShopError('UNAVAILABLE');
    if (product.stock < qty) {
      throw new ShopError('OUT_OF_STOCK', { name: product.name, available: product.stock });
    }
    return { productId: product.id, name: product.name, priceCents: product.priceCents, qty };
  });
  const totalCents = items.reduce((sum, item) => sum + item.priceCents * item.qty, 0);
  if (expectedTotalCents != null && expectedTotalCents !== totalCents) {
    throw new ShopError('PRICE_CHANGED');
  }
  return { items, totalCents };
}

function newOrder({ id, input, items, totalCents }) {
  const now = new Date().toISOString();
  return {
    id,
    token: input.token,
    userId: input.userId,
    username: input.username || null,
    name: input.name,
    phone: input.phone,
    address: input.address,
    note: input.note || '',
    paymentMethod: input.paymentMethod,
    paymentStatus: input.paymentMethod === 'cod' ? 'unpaid' : 'awaiting_receipt',
    status: 'pending',
    items,
    totalCents,
    receipt: null,
    receiptRev: 0,
    stockDeducted: true,
    createdAt: now,
    updatedAt: now,
  };
}

const isCustomerCancellable = (order) =>
  order.status === 'pending' &&
  ['unpaid', 'awaiting_receipt', 'rejected'].includes(order.paymentStatus);

const canUploadReceipt = (order) =>
  order.paymentMethod !== 'cod' &&
  ['pending', 'confirmed'].includes(order.status) &&
  ['awaiting_receipt', 'awaiting_review', 'rejected'].includes(order.paymentStatus);

/** Mutates the order. Returns the items whose stock must be given back. */
function applyStatus(order, status, { byUserId } = {}) {
  if (!order || (byUserId != null && order.userId !== byUserId)) throw new ShopError('NOT_FOUND');
  if (order.status === status) return { changed: false, restock: [] };
  if (byUserId != null && (status !== 'cancelled' || !isCustomerCancellable(order))) {
    throw new ShopError('NOT_ALLOWED');
  }
  if (!TRANSITIONS[order.status]?.includes(status)) throw new ShopError('BAD_TRANSITION');

  let restock = [];
  if (status === 'cancelled' && order.stockDeducted) {
    restock = order.items.filter((item) => item.productId != null);
    order.stockDeducted = false;
  }
  if (status === 'delivered') order.paymentStatus = 'approved';
  order.status = status;
  order.updatedAt = new Date().toISOString();
  return { changed: true, restock };
}

/** `rev` stops an old button from approving a receipt the customer has since replaced. */
function applyReview(order, approve, rev) {
  if (!order) throw new ShopError('NOT_FOUND');
  const open = ['pending', 'confirmed'].includes(order.status);
  if (!open || order.paymentStatus !== 'awaiting_review' || order.receiptRev !== rev) {
    return { changed: false };
  }
  order.paymentStatus = approve ? 'approved' : 'rejected';
  if (approve) order.status = 'confirmed';
  order.updatedAt = new Date().toISOString();
  return { changed: true };
}

function applyReceipt(order, userId, receipt) {
  if (!order || order.userId !== userId) throw new ShopError('NOT_FOUND');
  if (!canUploadReceipt(order)) throw new ShopError('NOT_ALLOWED');
  order.receipt = receipt;
  order.receiptRev += 1;
  order.paymentStatus = 'awaiting_review';
  order.updatedAt = new Date().toISOString();
}

module.exports = {
  STATUSES,
  TRANSITIONS,
  MAX_QTY,
  MAX_CART_LINES,
  ShopError,
  clampQty,
  categoryKey,
  formatOrderId,
  buildOrderItems,
  newOrder,
  isCustomerCancellable,
  canUploadReceipt,
  applyStatus,
  applyReview,
  applyReceipt,
};
