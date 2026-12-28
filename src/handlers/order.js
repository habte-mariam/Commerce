const config = require('../config');
const { findProduct } = require('./catalog');
const { mainMenuKeyboard } = require('../utils/keyboards');

const orders = [];
const pendingCheckouts = new Map();

function getOrdersByUser(userId) {
  return orders.filter((order) => String(order.userId) === String(userId));
}

function formatOrderSummary(order) {
  return [
    `Order #${order.id}`,
    `Product: ${order.productName} (${order.price} ETB)`,
    `Customer: ${order.customerName}`,
    `Phone: ${order.phone}`,
    `Address: ${order.address}`,
    `Status: ${order.status}`,
  ].join('\n');
}

async function notifyAdmins(bot, order) {
  if (!config.adminIds.length) {
    console.warn('No ADMIN_IDS configured; skipping admin order notification');
    return;
  }

  const text = [
    '🆕 New Commerce Order',
    formatOrderSummary(order),
    `Telegram User ID: ${order.userId}`,
  ].join('\n');

  for (const adminId of config.adminIds) {
    try {
      await bot.sendMessage(adminId, text);
    } catch (err) {
      console.error(`Failed to notify admin ${adminId}:`, err.message);
    }
  }
}

function registerOrderHandlers(bot) {
  bot.onText(/\/cancel/, async (msg) => {
    const userId = String(msg.from?.id || msg.chat.id);
    if (pendingCheckouts.has(userId)) {
      pendingCheckouts.delete(userId);
      await bot.sendMessage(msg.chat.id, 'Checkout cancelled.', mainMenuKeyboard());
    }
  });

  bot.on('callback_query', async (query) => {
    const data = query.data || '';
    if (!data.startsWith('order:')) return;

    const chatId = query.message?.chat?.id;
    const userId = String(query.from?.id || chatId);
    if (!chatId) return;

    const productId = data.replace('order:', '');
    const product = findProduct(productId);
    await bot.answerCallbackQuery(query.id);

    if (!product) {
      await bot.sendMessage(chatId, 'That product is no longer available.');
      return;
    }

    pendingCheckouts.set(userId, {
      step: 'name',
      product,
      data: {},
    });

    await bot.sendMessage(
      chatId,
      `Ordering *${product.name}* (${product.price} ETB).\n\nStep 1/3: What is your full name? (Send /cancel to abort)`,
      { parse_mode: 'Markdown' }
    );
  });

  bot.on('message', async (msg) => {
    const text = (msg.text || '').trim();
    if (!text || text.startsWith('/')) return;

    const chatId = msg.chat.id;
    const userId = String(msg.from?.id || chatId);
    const session = pendingCheckouts.get(userId);
    if (!session) return;

    if (session.step === 'name') {
      session.data.customerName = text;
      session.step = 'phone';
      await bot.sendMessage(chatId, 'Step 2/3: Send your phone number (e.g., +2519...).');
      return;
    }

    if (session.step === 'phone') {
      session.data.phone = text;
      session.step = 'address';
      await bot.sendMessage(chatId, 'Step 3/3: Send your delivery address / kebele / landmark.');
      return;
    }

    if (session.step === 'address') {
      session.data.address = text;

      const order = {
        id: `ORD-${Date.now().toString().slice(-6)}`,
        userId,
        productId: session.product.id,
        productName: session.product.name,
        price: session.product.price,
        customerName: session.data.customerName,
        phone: session.data.phone,
        address: session.data.address,
        status: 'PENDING',
        createdAt: new Date().toISOString(),
      };

      orders.push(order);
      pendingCheckouts.delete(userId);

      await bot.sendMessage(
        chatId,
        `✅ Order received!\n\n${formatOrderSummary(order)}`,
        mainMenuKeyboard()
      );

      await notifyAdmins(bot, order);
    }
  });
}

module.exports = {
  getOrdersByUser,
  registerOrderHandlers,
};
