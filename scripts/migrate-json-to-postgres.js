'use strict';

/** One-time copy of data/commerce.json into the PostgreSQL database in DATABASE_URL. */
require('dotenv').config();

const config = require('../src/config');
const JsonStore = require('../src/db/jsonStore');
const PostgresStore = require('../src/db/postgresStore');

async function main() {
  if (!config.DATABASE_URL) throw new Error('Set DATABASE_URL in .env first.');
  const source = new JsonStore(config.DB_FILE, config);
  await source.init();
  const target = new PostgresStore(config.DATABASE_URL, config);
  try {
    await target.init();
    const counts = await target.importState(source.state);
    console.log(`Imported ${counts.products} products and ${counts.orders} orders.`);
  } finally {
    await target.close();
  }
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
