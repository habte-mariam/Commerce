const { mainMenuKeyboard } = require('../utils/keyboards');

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
    await bot.sendMessage(
      msg.chat.id,
      'Order history is coming in Step 3. Use "🛍 Browse Products" to view items.',
      mainMenuKeyboard()
    );
  });
}

module.exports = { registerStartHandlers };
