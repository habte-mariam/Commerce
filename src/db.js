const fs = require('fs');
const path = require('path');

const DB_FILE = process.env.DB_FILE || path.join(__dirname, '..', 'data', 'commerce.json');

const SEED_PRODUCTS = [
  {
    id: 'shoe-01',
    name: 'Classic Runner',
    price: 3200,
    description: 'Lightweight everyday sneaker for daily wear.',
  },
  {
    id: 'shoe-02',
    name: 'Court Leather',
    price: 3850,
    description: 'Clean low-top leather finish with cushioned sole.',
  },
  {
    id: 'shoe-03',
    name: 'Trail Grip',
    price: 4100,
    description: 'Reinforced outsole built for rough roads.',
  },
];

function ensureDb() {
  const dir = path.dirname(DB_FILE);
  fs.mkdirSync(dir, { recursive: true });

  if (!fs.existsSync(DB_FILE)) {
    const initial = {
      products: SEED_PRODUCTS,
      orders: [],
    };
    writeDb(initial);
    return initial;
  }

  try {
    const raw = fs.readFileSync(DB_FILE, 'utf8');
    const parsed = JSON.parse(raw);
    return {
      products: Array.isArray(parsed.products) ? parsed.products : SEED_PRODUCTS,
      orders: Array.isArray(parsed.orders) ? parsed.orders : [],
    };
  } catch (err) {
    console.error('Failed to read DB file, recreating backup:', err.message);
    const initial = { products: SEED_PRODUCTS, orders: [] };
    writeDb(initial);
    return initial;
  }
}

function writeDb(data) {
  const dir = path.dirname(DB_FILE);
  fs.mkdirSync(dir, { recursive: true });
  const tmpFile = `${DB_FILE}.tmp`;
  fs.writeFileSync(tmpFile, JSON.stringify(data, null, 2), 'utf8');
  fs.renameSync(tmpFile, DB_FILE);
}

function getProducts() {
  return ensureDb().products;
}

function findProductById(id) {
  return getProducts().find((p) => p.id === id) || null;
}

function addProduct({ name, price, description }) {
  const db = ensureDb();
  const slug = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/(^-|-$)/g, '')
    .slice(0, 20) || 'item';
  const product = {
    id: `${slug}-${Date.now().toString().slice(-4)}`,
    name: String(name).trim(),
    price: Number(price),
    description: String(description || '').trim(),
  };
  db.products.push(product);
  writeDb(db);
  return product;
}

function deleteProduct(id) {
  const db = ensureDb();
  const before = db.products.length;
  db.products = db.products.filter((p) => p.id !== id);
  if (db.products.length === before) return false;
  writeDb(db);
  return true;
}

function createOrder(orderInput) {
  const db = ensureDb();
  const order = {
    id: `ORD-${Date.now().toString().slice(-6)}`,
    status: 'PENDING',
    createdAt: new Date().toISOString(),
    ...orderInput,
  };
  db.orders.push(order);
  writeDb(db);
  return order;
}

function getOrders() {
  return ensureDb().orders;
}

function getOrdersByUser(userId) {
  return getOrders().filter((o) => String(o.userId) === String(userId));
}

function updateOrderStatus(orderId, status) {
  const db = ensureDb();
  const target = db.orders.find((o) => o.id === orderId);
  if (!target) return null;
  target.status = status;
  target.updatedAt = new Date().toISOString();
  writeDb(db);
  return target;
}

module.exports = {
  DB_FILE,
  getProducts,
  findProductById,
  addProduct,
  deleteProduct,
  createOrder,
  getOrders,
  getOrdersByUser,
  updateOrderStatus,
};
