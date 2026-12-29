'use strict';

const rules = require('./rules');

const SCHEMA = `
CREATE TABLE IF NOT EXISTS products (
  id SERIAL PRIMARY KEY,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  price_cents INTEGER NOT NULL CHECK (price_cents >= 0),
  stock INTEGER NOT NULL CHECK (stock >= 0),
  category TEXT NOT NULL,
  photo_id TEXT,
  active BOOLEAN NOT NULL DEFAULT TRUE
);
CREATE TABLE IF NOT EXISTS cart_items (
  user_id BIGINT NOT NULL,
  product_id INTEGER NOT NULL REFERENCES products(id),
  qty INTEGER NOT NULL CHECK (qty > 0),
  added_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (user_id, product_id)
);
CREATE TABLE IF NOT EXISTS orders (
  id TEXT PRIMARY KEY,
  token TEXT UNIQUE,
  user_id BIGINT NOT NULL,
  username TEXT,
  name TEXT NOT NULL,
  phone TEXT NOT NULL,
  address TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  payment_method TEXT NOT NULL,
  payment_status TEXT NOT NULL,
  status TEXT NOT NULL,
  items JSONB NOT NULL,
  total_cents BIGINT NOT NULL,
  receipt JSONB,
  receipt_rev INTEGER NOT NULL DEFAULT 0,
  stock_deducted BOOLEAN NOT NULL,
  created_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL
);
CREATE INDEX IF NOT EXISTS orders_user_idx ON orders (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS orders_status_idx ON orders (status, created_at DESC);
CREATE TABLE IF NOT EXISTS sessions (
  user_id BIGINT PRIMARY KEY,
  data JSONB NOT NULL
);
CREATE SEQUENCE IF NOT EXISTS order_seq;
ALTER TABLE products ADD COLUMN IF NOT EXISTS photos JSONB;
`;

const PRODUCT_COLUMNS = {
  photos: 'photos',
  name: 'name',
  description: 'description',
  priceCents: 'price_cents',
  stock: 'stock',
  category: 'category',
  photoId: 'photo_id',
};

/** Anything that is not a valid product id becomes 0, which matches no row. */
const toId = (value) => {
  const id = Number(value);
  return Number.isInteger(id) && id > 0 && id <= 2147483647 ? id : 0;
};

const toProduct = (row) =>
  row
    ? {
        id: row.id,
        name: row.name,
        description: row.description,
        priceCents: row.price_cents,
        stock: row.stock,
        category: row.category,
        photoId: row.photo_id,
        photos: row.photos || [],
        active: row.active,
      }
    : null;

const toOrder = (row) =>
  row
    ? {
        id: row.id,
        token: row.token,
        userId: Number(row.user_id),
        username: row.username,
        name: row.name,
        phone: row.phone,
        address: row.address,
        note: row.note,
        paymentMethod: row.payment_method,
        paymentStatus: row.payment_status,
        status: row.status,
        items: row.items,
        totalCents: Number(row.total_cents),
        receipt: row.receipt,
        receiptRev: row.receipt_rev,
        stockDeducted: row.stock_deducted,
        createdAt: new Date(row.created_at).toISOString(),
        updatedAt: new Date(row.updated_at).toISOString(),
      }
    : null;

const INSERT_ORDER = `INSERT INTO orders (id, token, user_id, username, name, phone, address, note,
  payment_method, payment_status, status, items, total_cents, receipt, receipt_rev,
  stock_deducted, created_at, updated_at)
  VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18)`;

const orderValues = (o) => [
  o.id, o.token, o.userId, o.username, o.name, o.phone, o.address, o.note,
  o.paymentMethod, o.paymentStatus, o.status, JSON.stringify(o.items), o.totalCents,
  o.receipt ? JSON.stringify(o.receipt) : null, o.receiptRev, o.stockDeducted,
  o.createdAt, o.updatedAt,
];

class PostgresStore {
  constructor(connectionString, { TIME_ZONE = 'UTC' } = {}) {
    const { Pool } = require('pg');
    this.pool = new Pool({ connectionString, max: 5 });
    // Hosted databases close idle connections; without this listener that would crash Node.
    this.pool.on('error', (error) => console.error('PostgreSQL pool error:', error.message));
    this.timeZone = TIME_ZONE;
  }

  async init() {
    await this.pool.query(SCHEMA);
  }

  async close() {
    await this.pool.end();
  }

  async _query(sql, params) {
    const result = await this.pool.query(sql, params);
    return result.rows;
  }

  async _transaction(work) {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const result = await work(client);
      await client.query('COMMIT');
      return result;
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {});
      throw error;
    } finally {
      client.release();
    }
  }

  async _page(table, where, params, orderBy, page = 0, pageSize = 6) {
    const clause = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const [{ n }] = await this._query(`SELECT COUNT(*)::int AS n FROM ${table} ${clause}`, params);
    const pages = Math.max(1, Math.ceil(n / pageSize));
    const current = Math.min(Math.max(0, page | 0), pages - 1);
    const rows = await this._query(
      `SELECT * FROM ${table} ${clause} ORDER BY ${orderBy}
       LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
      [...params, pageSize, current * pageSize]
    );
    return { rows, total: n, page: current, pages };
  }

  // ---------- products ----------

  listCategories() {
    return this._query(
      `SELECT category AS name, COUNT(*)::int AS count FROM products
       WHERE active GROUP BY category ORDER BY category`
    );
  }

  async listProducts({ category, search, page, pageSize } = {}) {
    const where = ['active'];
    const params = [];
    if (category) {
      params.push(category);
      where.push(`category = $${params.length}`);
    }
    if (search) {
      params.push(`%${search.replace(/[\\%_]/g, '\\$&')}%`);
      const n = `$${params.length}`;
      where.push(`(name ILIKE ${n} OR description ILIKE ${n} OR category ILIKE ${n})`);
    }
    const { rows, ...meta } = await this._page('products', where, params, 'id', page, pageSize);
    return { items: rows.map(toProduct), ...meta };
  }

  async getProduct(id) {
    const rows = await this._query('SELECT * FROM products WHERE id = $1 AND active', [toId(id)]);
    return toProduct(rows[0]);
  }

  async createProduct(data) {
    const rows = await this._query(
      `INSERT INTO products (name, description, price_cents, stock, category, photo_id)
       VALUES ($1,$2,$3,$4,$5,$6) RETURNING *`,
      [data.name, data.description || '', data.priceCents, data.stock, data.category, data.photoId || null]
    );
    return toProduct(rows[0]);
  }

  async updateProduct(id, patch) {
    const sets = [];
    const params = [toId(id)];
    for (const [key, column] of Object.entries(PRODUCT_COLUMNS)) {
      if (patch[key] === undefined) continue;
      params.push(key === 'photos' ? JSON.stringify(patch[key]) : patch[key]);
      sets.push(`${column} = $${params.length}`);
    }
    if (!sets.length) return this.getProduct(id);
    const rows = await this._query(
      `UPDATE products SET ${sets.join(', ')} WHERE id = $1 AND active RETURNING *`,
      params
    );
    return toProduct(rows[0]);
  }

  deleteProduct(id) {
    return this._transaction(async (db) => {
      const result = await db.query(
        'UPDATE products SET active = FALSE WHERE id = $1 AND active RETURNING id',
        [toId(id)]
      );
      if (!result.rows.length) return false;
      await db.query('DELETE FROM cart_items WHERE product_id = $1', [toId(id)]);
      return true;
    });
  }

  // ---------- cart ----------

  async getCart(userId) {
    const rows = await this._query(
      'SELECT product_id, qty FROM cart_items WHERE user_id = $1 ORDER BY added_at, product_id',
      [userId]
    );
    return rows.map((row) => ({ productId: row.product_id, qty: row.qty }));
  }

  addToCart(userId, productId) {
    return this._transaction(async (db) => {
      await db.query('SELECT pg_advisory_xact_lock($1)', [userId]);
      const found = await db.query('SELECT * FROM products WHERE id = $1 AND active', [toId(productId)]);
      const product = toProduct(found.rows[0]);
      if (!product) throw new rules.ShopError('UNAVAILABLE');
      if (product.stock < 1) throw new rules.ShopError('OUT_OF_STOCK', { name: product.name, available: 0 });
      const lines = await db.query('SELECT product_id, qty FROM cart_items WHERE user_id = $1', [userId]);
      const current = lines.rows.find((row) => row.product_id === product.id)?.qty || 0;
      if (!current && lines.rows.length >= rules.MAX_CART_LINES) throw new rules.ShopError('CART_FULL');
      const qty = Math.min(current + 1, product.stock, rules.MAX_QTY);
      await db.query(
        `INSERT INTO cart_items (user_id, product_id, qty) VALUES ($1,$2,$3)
         ON CONFLICT (user_id, product_id) DO UPDATE SET qty = EXCLUDED.qty`,
        [userId, product.id, qty]
      );
      return { qty, limited: qty === current };
    });
  }

  setCartQty(userId, productId, wanted) {
    return this._transaction(async (db) => {
      await db.query('SELECT pg_advisory_xact_lock($1)', [userId]);
      const key = [userId, toId(productId)];
      const line = await db.query(
        `SELECT p.stock, p.active FROM cart_items c JOIN products p ON p.id = c.product_id
         WHERE c.user_id = $1 AND c.product_id = $2`,
        key
      );
      if (!line.rows.length) return { qty: 0, missing: true };
      const stock = line.rows[0].active ? line.rows[0].stock : 0;
      const qty = rules.clampQty(wanted, stock);
      if (qty) {
        await db.query('UPDATE cart_items SET qty = $3 WHERE user_id = $1 AND product_id = $2', [...key, qty]);
      } else {
        await db.query('DELETE FROM cart_items WHERE user_id = $1 AND product_id = $2', key);
      }
      return { qty, limited: qty < wanted };
    });
  }

  async clearCart(userId) {
    await this._query('DELETE FROM cart_items WHERE user_id = $1', [userId]);
  }

  // ---------- conversation state ----------

  async getSession(userId) {
    const rows = await this._query('SELECT data FROM sessions WHERE user_id = $1', [userId]);
    return rows[0]?.data || null;
  }

  async setSession(userId, data) {
    await this._query(
      `INSERT INTO sessions (user_id, data) VALUES ($1,$2)
       ON CONFLICT (user_id) DO UPDATE SET data = EXCLUDED.data`,
      [userId, JSON.stringify(data)]
    );
  }

  async clearSession(userId) {
    await this._query('DELETE FROM sessions WHERE user_id = $1', [userId]);
  }

  // ---------- orders ----------

  createOrder(input) {
    return this._transaction(async (db) => {
      await db.query('SELECT pg_advisory_xact_lock($1)', [input.userId]);
      const existing = await db.query('SELECT * FROM orders WHERE token = $1', [input.token]);
      if (existing.rows.length) return { order: toOrder(existing.rows[0]), created: false };

      // Lock product rows in id order, so two buyers cannot oversell or deadlock.
      const cart = await db.query(
        `SELECT p.*, c.qty AS cart_qty FROM cart_items c JOIN products p ON p.id = c.product_id
         WHERE c.user_id = $1 ORDER BY p.id FOR UPDATE OF p`,
        [input.userId]
      );
      const lines = cart.rows.map((row) => ({ product: toProduct(row), qty: row.cart_qty }));
      const { items, totalCents } = rules.buildOrderItems(lines, input.expectedTotalCents);
      for (const { product, qty } of lines) {
        await db.query('UPDATE products SET stock = stock - $2 WHERE id = $1', [product.id, qty]);
      }

      const seq = await db.query("SELECT nextval('order_seq')::int AS n");
      const id = rules.formatOrderId(seq.rows[0].n, new Date(), this.timeZone);
      const order = rules.newOrder({ id, input, items, totalCents });
      await db.query(INSERT_ORDER, orderValues(order));
      await db.query('DELETE FROM cart_items WHERE user_id = $1', [input.userId]);
      return { order, created: true };
    });
  }

  async getOrder(id) {
    const rows = await this._query('SELECT * FROM orders WHERE id = $1', [id]);
    return toOrder(rows[0]);
  }

  async listOrders({ status, userId, paymentStatus, page, pageSize } = {}) {
    const where = [];
    const params = [];
    const add = (column, value) => {
      params.push(value);
      where.push(`${column} = $${params.length}`);
    };
    if (status) add('status', status);
    if (userId != null) add('user_id', userId);
    if (paymentStatus) {
      add('payment_status', paymentStatus);
      where.push("status <> 'cancelled'");
    }
    const { rows, ...meta } = await this._page(
      'orders', where, params, 'created_at DESC, id DESC', page, pageSize
    );
    return { items: rows.map(toOrder), ...meta };
  }

  async _lockOrder(db, id) {
    const result = await db.query('SELECT * FROM orders WHERE id = $1 FOR UPDATE', [id]);
    return toOrder(result.rows[0]);
  }

  async _saveOrder(db, o) {
    await db.query(
      `UPDATE orders SET status = $2, payment_status = $3, receipt = $4, receipt_rev = $5,
       stock_deducted = $6, updated_at = $7 WHERE id = $1`,
      [o.id, o.status, o.paymentStatus, o.receipt ? JSON.stringify(o.receipt) : null,
        o.receiptRev, o.stockDeducted, o.updatedAt]
    );
  }

  setOrderStatus(id, status, options) {
    return this._transaction(async (db) => {
      const order = await this._lockOrder(db, id);
      const { changed, restock } = rules.applyStatus(order, status, options);
      for (const item of [...restock].sort((a, b) => a.productId - b.productId)) {
        await db.query('UPDATE products SET stock = stock + $2 WHERE id = $1', [item.productId, item.qty]);
      }
      if (changed) await this._saveOrder(db, order);
      return { order, changed };
    });
  }

  reviewPayment(id, approve, rev) {
    return this._transaction(async (db) => {
      const order = await this._lockOrder(db, id);
      const { changed } = rules.applyReview(order, approve, rev);
      if (changed) await this._saveOrder(db, order);
      return { order, changed };
    });
  }

  attachReceipt(id, userId, receipt) {
    return this._transaction(async (db) => {
      const order = await this._lockOrder(db, id);
      rules.applyReceipt(order, userId, receipt);
      await this._saveOrder(db, order);
      const twin = await db.query(
        "SELECT id FROM orders WHERE id <> $1 AND receipt->>'uniqueId' = $2 LIMIT 1",
        [id, receipt.uniqueId]
      );
      return { order, duplicateOf: twin.rows[0]?.id || null };
    });
  }

  async stats() {
    const counts = await this._query('SELECT status, COUNT(*)::int AS n FROM orders GROUP BY status');
    const byStatus = Object.fromEntries(rules.STATUSES.map((status) => [status, 0]));
    for (const row of counts) byStatus[row.status] = row.n;
    const [money] = await this._query(
      `SELECT COALESCE(SUM(total_cents) FILTER (WHERE payment_status = 'approved'), 0)::bigint AS revenue,
              COUNT(*) FILTER (WHERE payment_status = 'awaiting_review')::int AS review
       FROM orders WHERE status <> 'cancelled'`
    );
    const [products] = await this._query(
      `SELECT COUNT(*)::int AS n, COUNT(*) FILTER (WHERE stock = 0)::int AS out
       FROM products WHERE active`
    );
    return {
      total: counts.reduce((sum, row) => sum + row.n, 0),
      byStatus,
      revenueCents: Number(money.revenue),
      awaitingReview: money.review,
      products: products.n,
      outOfStock: products.out,
    };
  }

  /** Used by scripts/migrate-json-to-postgres.js. Refuses to touch a shop that has data. */
  importState(state) {
    return this._transaction(async (db) => {
      const existing = await db.query(
        'SELECT (SELECT COUNT(*) FROM products)::int + (SELECT COUNT(*) FROM orders)::int AS n'
      );
      if (existing.rows[0].n) throw new Error('PostgreSQL already has products or orders. Nothing imported.');
      for (const p of state.products) {
        await db.query(
          `INSERT INTO products (id, name, description, price_cents, stock, category, photo_id, active, photos)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
          [p.id, p.name, p.description, p.priceCents, p.stock, p.category, p.photoId, p.active, JSON.stringify(p.photos || [])]
        );
      }
      for (const order of state.orders) await db.query(INSERT_ORDER, orderValues(order));
      await db.query("SELECT setval(pg_get_serial_sequence('products', 'id'), $1, false)", [state.nextProductId]);
      await db.query("SELECT setval('order_seq', $1, false)", [state.nextOrderSeq]);
      return { products: state.products.length, orders: state.orders.length };
    });
  }
}

module.exports = PostgresStore;
