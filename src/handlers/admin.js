const config = require('../config');
const db = require('../db');

const VALID_STATUSES = ['PENDING', 'CONFIRMED', 'DELIVERED', 'CANCELLED'];

function guardAdmin(bot, msg) {
  const userId = msg.from?.id;
  if (!config.isAdmin(userId)) {
    bot.sendMessage(msg.chat.id, 'Admin access only.');
    return false;
  }
  return true;
}

function registerAdminHandlers(bot) {
  bot.onText(/\/admin/, async (msg) => {
    if (!guardAdmin(bot, msg)) return;

    const products = db.getProducts();
    const orders = db.getOrders();
    const pending = orders.filter((o) => o.status === 'PENDING').length;

    await bot.sendMessage(
      msg.chat.id,
      [
        '🛠 *Commerce Admin*',
        `Products: ${products.length}`,
        `Total Orders: ${orders.length} (Pending: ${pending})`,
        '',
        'Commands:',
        '• `/orders` — list recent orders',
        '• `/setstatus ORD-123456 CONFIRMED` — update status',
        '• `/addproduct Suede Loafer | 4500 | Soft sole` — add product',
        '• `/delproduct shoe-01` — remove product',
      ].join('\n'),
      { parse_mode: 'Markdown' }
    );
  });

  bot.onText(/\/orders/, async (msg) => {
    if (!guardAdmin(bot, msg)) return;

    const orders = db.getOrders().slice(-10).reverse();
    if (!orders.length) {
      await bot.sendMessage(msg.chat.id, 'No orders yet.');
      return;
    }

    const lines = orders.map(
      (o) => `• *${o.id}* — ${o.productName} (${o.price} ETB) [${o.status}]\n  ${o.customerName} | ${o.phone} | ${o.address}`
    );

    await bot.sendMessage(msg.chat.id, lines.join('\n\n'), { parse_mode: 'Markdown' });
  });

  bot.onText(/\/setstatus\s+(\S+)\s+(\S+)/i, async (msg, match) => {
    if (!guardAdmin(bot, msg)) return;

    const orderId = match[1].toUpperCase();
    const status = match[2].toUpperCase();

    if (!VALID_STATUSES.includes(status)) {
      await bot.sendMessage(
        msg.chat.id,
        `Invalid status. Use one of: ${VALID_STATUSES.join(', ')}`
      );
      return;
    }

    const updated = db.updateOrderStatus(orderId, status);
    if (!updated) {
      await bot.sendMessage(msg.chat.id, `Order ${orderId} not found.`);
      return;
    }

    await bot.sendMessage(msg.chat.id, `Updated ${updated.id} -> ${updated.status}`);
    try {
      await bot.sendMessage(
        updated.userId,
        `📦 Your order #${updated.id} (${updated.productName}) status is now: *${updated.status}*`,
        { parse_mode: 'Markdown' }
      );
    } catch (err) {
      console.error('Could not notify customer:', err.message);
    }
  });

  bot.onText(/\/addproduct\s+(.+)/i, async (msg, match) => {
    if (!guardAdmin(bot, msg)) return;

    const parts = match[1].split('|').map((s) => s.trim());
    const [name, priceRaw, description = ''] = parts;
    const price = Number(priceRaw);

    if (!name || !Number.isFinite(price) || price <= 0) {
      await bot.sendMessage(
        msg.chat.id,
        'Format: /addproduct Name | Price | Description'
      );
      return;
    }

    const created = db.addProduct({ name, price, description });
    await bot.sendMessage(
      msg.chat.id,
      `Added product \`${created.id}\`: *${created.name}* (${created.price} ETB)`,
      { parse_mode: 'Markdown' }
    );
  });

  bot.onText(/\/delproduct\s+(\S+)/i, async (msg, match) => {
    if (!guardAdmin(bot, msg)) return;

    const id = match[1].trim();
    const removed = db.deleteProduct(id);
    await bot.sendMessage(
      msg.chat.id,
      removed ? `Deleted product ${id}.` : `Product ${id} not found.`
    );
  });
}

module.exports = { registerAdminHandlers };
