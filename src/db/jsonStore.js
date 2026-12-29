'use strict';

const fs = require('fs/promises');
const path = require('path');
const rules = require('./rules');
const { emptyState, migrateLegacy } = require('./legacy');

const EDITABLE = ['name', 'description', 'priceCents', 'stock', 'category', 'photoId', 'photos'];

function paginate(all, page = 0, pageSize = 6) {
  const pages = Math.max(1, Math.ceil(all.length / pageSize));
  const current = Math.min(Math.max(0, page | 0), pages - 1);
  return {
    items: all.slice(current * pageSize, (current + 1) * pageSize),
    total: all.length,
    page: current,
    pages,
  };
}

class JsonStore {
  constructor(file, { TIME_ZONE = 'UTC' } = {}) {
    this.file = file;
    this.timeZone = TIME_ZONE;
    this.state = emptyState();
    this.queue = Promise.resolve();
  }

  async init() {
    await fs.mkdir(path.dirname(this.file), { recursive: true });
    let raw = '';
    try {
      raw = await fs.readFile(this.file, 'utf8');
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
    if (!raw.trim()) return this._persist(this.state);

    let parsed;
    try {
      parsed = JSON.parse(raw);
    } catch {
      throw new Error(`${this.file} is not valid JSON. Fix or move it; it will not be overwritten.`);
    }
    if (parsed.version === 2) {
      this.state = { ...emptyState(), ...parsed };
      return undefined;
    }
    const backup = `${this.file}.backup-${Date.now()}`;
    await fs.writeFile(backup, raw);
    this.state = migrateLegacy(parsed);
    await this._persist(this.state);
    console.log(`Converted the old data file. The original is saved at ${backup}`);
    return undefined;
  }

  async close() {
    await this.queue;
  }

  async _persist(state) {
    const tmp = `${this.file}.tmp`;
    await fs.writeFile(tmp, JSON.stringify(state, null, 2));
    await fs.rename(tmp, this.file);
  }

  /** All changes run one at a time on a copy, which replaces the state only once saved. */
  _write(change) {
    const run = this.queue.then(async () => {
      const draft = structuredClone(this.state);
      const result = change(draft);
      await this._persist(draft);
      this.state = draft;
      return structuredClone(result);
    });
    this.queue = run.catch(() => {});
    return run;
  }

  async _read(query) {
    return structuredClone(query(this.state));
  }

  // ---------- products ----------

  listCategories() {
    return this._read((s) => {
      const counts = new Map();
      for (const p of s.products) {
        if (p.active) counts.set(p.category, (counts.get(p.category) || 0) + 1);
      }
      return [...counts]
        .map(([name, count]) => ({ name, count }))
        .sort((a, b) => a.name.localeCompare(b.name));
    });
  }

  listProducts({ category, search, page, pageSize } = {}) {
    return this._read((s) => {
      const needle = search?.toLowerCase();
      const found = s.products.filter(
        (p) =>
          p.active &&
          (!category || p.category === category) &&
          (!needle ||
            `${p.name}\n${p.description}\n${p.category}`.toLowerCase().includes(needle))
      );
      return paginate(found, page, pageSize);
    });
  }

  getProduct(id) {
    return this._read((s) => s.products.find((p) => p.id === Number(id) && p.active) || null);
  }

  createProduct(data) {
    return this._write((s) => {
      const product = {
        id: s.nextProductId++,
        name: data.name,
        description: data.description || '',
        priceCents: data.priceCents,
        stock: data.stock,
        category: data.category,
        photoId: data.photoId || null,
        active: true,
      };
      s.products.push(product);
      return product;
    });
  }

  updateProduct(id, patch) {
    return this._write((s) => {
      const product = s.products.find((p) => p.id === Number(id) && p.active);
      if (!product) return null;
      for (const key of EDITABLE) {
        if (patch[key] !== undefined) product[key] = patch[key];
      }
      return product;
    });
  }

  /** Soft delete: old orders still refer to the product. */
  deleteProduct(id) {
    return this._write((s) => {
      const product = s.products.find((p) => p.id === Number(id) && p.active);
      if (!product) return false;
      product.active = false;
      for (const cart of Object.values(s.carts)) delete cart[product.id];
      return true;
    });
  }

  // ---------- cart ----------

  getCart(userId) {
    return this._read((s) =>
      Object.entries(s.carts[userId] || {}).map(([productId, qty]) => ({
        productId: Number(productId),
        qty,
      }))
    );
  }

  addToCart(userId, productId) {
    return this._write((s) => {
      const product = s.products.find((p) => p.id === Number(productId) && p.active);
      if (!product) throw new rules.ShopError('UNAVAILABLE');
      if (product.stock < 1) throw new rules.ShopError('OUT_OF_STOCK', { name: product.name, available: 0 });
      const cart = (s.carts[userId] ||= {});
      const current = cart[product.id] || 0;
      if (!current && Object.keys(cart).length >= rules.MAX_CART_LINES) {
        throw new rules.ShopError('CART_FULL');
      }
      const qty = Math.min(current + 1, product.stock, rules.MAX_QTY);
      cart[product.id] = qty;
      return { qty, limited: qty === current };
    });
  }

  setCartQty(userId, productId, wanted) {
    return this._write((s) => {
      const cart = s.carts[userId];
      if (!cart?.[productId]) return { qty: 0, missing: true };
      const product = s.products.find((p) => p.id === Number(productId) && p.active);
      const qty = rules.clampQty(wanted, product?.stock || 0);
      if (qty) cart[productId] = qty;
      else delete cart[productId];
      return { qty, limited: qty < wanted };
    });
  }

  clearCart(userId) {
    return this._write((s) => {
      delete s.carts[userId];
    });
  }

  // ---------- conversation state ----------

  getSession(userId) {
    return this._read((s) => s.sessions[userId] || null);
  }

  setSession(userId, data) {
    return this._write((s) => {
      s.sessions[userId] = data;
    });
  }

  async clearSession(userId) {
    await this.queue;
    if (!this.state.sessions[userId]) return undefined;
    return this._write((s) => {
      delete s.sessions[userId];
    });
  }

  // ---------- orders ----------

  createOrder(input) {
    return this._write((s) => {
      const existing = s.orders.find((o) => o.token === input.token);
      if (existing) return { order: existing, created: false };

      const lines = Object.entries(s.carts[input.userId] || {}).map(([id, qty]) => ({
        product: s.products.find((p) => p.id === Number(id)),
        qty,
      }));
      const { items, totalCents } = rules.buildOrderItems(lines, input.expectedTotalCents);
      for (const { product, qty } of lines) product.stock -= qty;

      const id = rules.formatOrderId(s.nextOrderSeq++, new Date(), this.timeZone);
      const order = rules.newOrder({ id, input, items, totalCents });
      s.orders.push(order);
      delete s.carts[input.userId];
      return { order, created: true };
    });
  }

  getOrder(id) {
    return this._read((s) => s.orders.find((o) => o.id === id) || null);
  }

  listOrders({ status, userId, paymentStatus, page, pageSize } = {}) {
    return this._read((s) => {
      const found = s.orders
        .filter(
          (o) =>
            (!status || o.status === status) &&
            (userId == null || o.userId === userId) &&
            (!paymentStatus || (o.paymentStatus === paymentStatus && o.status !== 'cancelled'))
        )
        .reverse();
      return paginate(found, page, pageSize);
    });
  }

  setOrderStatus(id, status, options) {
    return this._write((s) => {
      const order = s.orders.find((o) => o.id === id);
      const { changed, restock } = rules.applyStatus(order, status, options);
      for (const item of restock) {
        const product = s.products.find((p) => p.id === item.productId);
        if (product) product.stock += item.qty;
      }
      return { order, changed };
    });
  }

  reviewPayment(id, approve, rev) {
    return this._write((s) => {
      const order = s.orders.find((o) => o.id === id);
      const { changed } = rules.applyReview(order, approve, rev);
      return { order, changed };
    });
  }

  attachReceipt(id, userId, receipt) {
    return this._write((s) => {
      const order = s.orders.find((o) => o.id === id);
      rules.applyReceipt(order, userId, receipt);
      const twin = s.orders.find((o) => o.id !== id && o.receipt?.uniqueId === receipt.uniqueId);
      return { order, duplicateOf: twin?.id || null };
    });
  }

  stats() {
    return this._read((s) => {
      const byStatus = Object.fromEntries(rules.STATUSES.map((status) => [status, 0]));
      let revenueCents = 0;
      let awaitingReview = 0;
      for (const order of s.orders) {
        byStatus[order.status] += 1;
        if (order.status === 'cancelled') continue;
        if (order.paymentStatus === 'approved') revenueCents += order.totalCents;
        if (order.paymentStatus === 'awaiting_review') awaitingReview += 1;
      }
      const active = s.products.filter((p) => p.active);
      return {
        total: s.orders.length,
        byStatus,
        revenueCents,
        awaitingReview,
        products: active.length,
        outOfStock: active.filter((p) => p.stock === 0).length,
      };
    });
  }
}

module.exports = JsonStore;
