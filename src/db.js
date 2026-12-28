'use strict';

/**
 * Repository factory. Handlers only ever see the async methods below, so the
 * storage engine is chosen purely by configuration.
 *
 *   init() close()
 *   listCategories() listProducts(query) getProduct(id)
 *   createProduct(data) updateProduct(id, patch) deleteProduct(id)
 *   getCart(userId) addToCart(userId, productId) setCartQty(userId, productId, qty) clearCart(userId)
 *   getSession(userId) setSession(userId, data) clearSession(userId)
 *   createOrder(input) getOrder(id) listOrders(query)
 *   setOrderStatus(id, status, options) reviewPayment(id, approve, rev)
 *   attachReceipt(id, userId, receipt) stats()
 */
function createStore(config) {
  if (config.DATABASE_URL) {
    const PostgresStore = require('./db/postgresStore');
    return new PostgresStore(config.DATABASE_URL, config);
  }
  const JsonStore = require('./db/jsonStore');
  return new JsonStore(config.DB_FILE, config);
}

module.exports = { createStore };
