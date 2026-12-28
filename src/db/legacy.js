'use strict';

/** Converts an older data/commerce.json (arrays or id-keyed objects) to the v2 layout. */

const { STATUSES } = require('./rules');

const emptyState = () => ({
  version: 2,
  nextProductId: 1,
  nextOrderSeq: 1,
  products: [],
  orders: [],
  carts: {},
  sessions: {},
});

const toList = (value) => {
  if (Array.isArray(value)) return value;
  if (value && typeof value === 'object') {
    return Object.entries(value).map(([key, entry]) => ({ id: key, ...entry }));
  }
  return [];
};

const toCents = (value) => {
  const number = Number(String(value ?? '').replace(/,/g, ''));
  return Number.isFinite(number) && number > 0 ? Math.round(number * 100) : 0;
};

const toCount = (value) => Math.max(0, Math.floor(Number(value)) || 0);

const STATUS_ALIASES = {
  new: 'pending',
  processing: 'confirmed',
  paid: 'confirmed',
  shipped: 'confirmed',
  completed: 'delivered',
  done: 'delivered',
  canceled: 'cancelled',
  rejected: 'cancelled',
};

const toStatus = (value) => {
  const status = String(value || '').toLowerCase();
  if (STATUSES.includes(status)) return status;
  return STATUS_ALIASES[status] || 'pending';
};

const toDate = (value) => {
  const date = new Date(value ?? Date.now());
  return Number.isNaN(date.getTime()) ? new Date().toISOString() : date.toISOString();
};

function migrateProducts(state, old) {
  const byOldId = new Map();
  for (const source of toList(old)) {
    let id = Number(source.id);
    if (!Number.isInteger(id) || id <= 0 || id > 2e9 || state.products.some((p) => p.id === id)) {
      id = state.nextProductId;
    }
    const photo = source.photoId ?? source.photo ?? source.fileId ?? source.file_id ?? source.image;
    const product = {
      id,
      name: String(source.name ?? source.title ?? `Product ${id}`).slice(0, 60),
      description: String(source.description ?? source.desc ?? '').slice(0, 600),
      priceCents: toCents(source.price),
      stock: toCount(source.stock ?? source.quantity ?? source.qty),
      category: String(source.category || 'General').trim().slice(0, 30) || 'General',
      photoId: typeof photo === 'string' ? photo : null,
      active: source.active !== false,
    };
    byOldId.set(String(source.id), product);
    state.products.push(product);
    state.nextProductId = Math.max(state.nextProductId, id + 1);
  }
  return byOldId;
}

function migrateItems(source, products) {
  const lines = Array.isArray(source.items) && source.items.length ? source.items : [source];
  return lines.map((line) => {
    const ref = line.productId ?? line.product?.id ?? line.product;
    const product = products.get(String(ref));
    return {
      productId: product ? product.id : null,
      name: String(line.name && line !== source ? line.name : line.productName ?? product?.name ?? 'Item'),
      priceCents: line.price != null ? toCents(line.price) : product?.priceCents ?? 0,
      qty: toCount(line.qty ?? line.quantity) || 1,
    };
  });
}

function migrateLegacy(old) {
  const state = emptyState();
  const products = migrateProducts(state, old?.products);

  toList(old?.orders).forEach((source, index) => {
    const items = migrateItems(source, products);
    const status = toStatus(source.status);
    let id = String(source.id ?? `OLD-${index + 1}`).replace(/:/g, '-').slice(0, 30);
    if (state.orders.some((order) => order.id === id)) id = `${id}-${index + 1}`;
    const userId = Number(source.userId ?? source.chatId ?? source.user?.id ?? source.customerId);
    const created = toDate(source.createdAt ?? source.date ?? source.timestamp);
    state.orders.push({
      id,
      token: null,
      userId: Number.isSafeInteger(userId) ? userId : 0,
      username: source.username ?? null,
      name: String(source.name ?? source.customerName ?? source.customer?.name ?? ''),
      phone: String(source.phone ?? source.customer?.phone ?? ''),
      address: String(source.address ?? source.customer?.address ?? ''),
      note: String(source.note ?? ''),
      paymentMethod: 'cod',
      paymentStatus: status === 'delivered' ? 'approved' : 'unpaid',
      status,
      items,
      totalCents:
        toCents(source.total) || items.reduce((sum, i) => sum + i.priceCents * i.qty, 0),
      receipt: null,
      receiptRev: 0,
      stockDeducted: false,
      createdAt: created,
      updatedAt: created,
    });
  });

  state.orders.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  state.nextOrderSeq = state.orders.length + 1;
  return state;
}

module.exports = { emptyState, migrateLegacy };
