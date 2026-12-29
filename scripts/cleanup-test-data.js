'use strict';
/*
 * Dry run: node scripts/cleanup-test-data.js --order ORD-261229-0001 --product 3
 * Delete:  add --yes. Orders are removed permanently and stock is NOT restored.
 * JSON storage only: stop the bot first, or it will overwrite the change.
 */
require('dotenv').config();
const config = require('../src/config');
const { createStore } = require('../src/db');

async function cleanup(store, args, log = console.log) {
  const yes = args.includes('--yes');
  for (let i = 0; i < args.length; i += 1) {
    const [flag, id] = [args[i], args[i + 1]];
    if (flag === '--order') {
      const order = await store.getOrder(id);
      log(order ? `Order ${order.id}: ${order.name}, ${order.status}` : `Order ${id}: not found`);
      if (order && yes) {
        if (store.pool) await store.pool.query('DELETE FROM orders WHERE id = $1', [order.id]);
        else await store._write((s) => { s.orders = s.orders.filter((o) => o.id !== order.id); });
      }
    } else if (flag === '--product') {
      const product = await store.getProduct(id);
      log(product ? `Product ${product.id}: ${product.name}` : `Product ${id}: not found`);
      if (product && yes) await store.deleteProduct(product.id); // soft delete
    }
  }
  log(yes ? 'Done.' : 'Dry run. Add --yes to delete.');
}

if (require.main === module) {
  const store = createStore(config);
  store
    .init()
    .then(() => cleanup(store, process.argv.slice(2)))
    .catch((error) => { console.error(error.message); process.exitCode = 1; })
    .finally(() => store.close());
}

module.exports = { cleanup };
