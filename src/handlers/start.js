const { mainMenuKeyboard } = require('../utils/keyboards');
const { getOrdersByUser } = require('./order');

function registerStartHandlers(bot) {
  bot.onText(/\/start/, async (msg) => {
    const firstName = msg.from?.first_name || 'there';
    await bot.sendMessage(
      msg.chat.id,
      `Welcome, ${firstName}! Choose an option below:`,
      mainMenuKeyboard()
    );
  });

  bot.onText(/^ℹ️ About Store$/, async (msg) => {
    await bot.sendMessage(
      msg.chat.id,
      'Commerce Store — browse available items, inspect details, and place an order directly here.',
      mainMenuKeyboard()
    );
  });

  bot.onText(/^📦 My Orders$/, async (msg) => {
    const userId = String(msg.from?.id || msg.chat.id);
    const userOrders = getOrdersByUser(userId);

    if (!userOrders.length) {
      await bot.sendMessage(
        msg.chat.id,
        'You have no orders yet. Tap "🛍 Browse Products" to place one.',
        mainMenuKeyboard()
      );
      return;
    }

    const lines = userOrders
      .slice(-5)
      .reverse()
      .map((o) => `• #${o.id} — ${o.productName} (${o.price} ETB) [${o.status}]`);

    await bot.sendMessage(
      msg.chat.id,
      `Your recent orders:\n${lines.join('\n')}`,
      mainMenuKeyboard()
    );
  });
}

module.exports = { registerStartHandlers };
