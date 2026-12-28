const TelegramBot = require('node-telegram-bot-api');
const config = require('./src/config');

const bot = new TelegramBot(config.botToken, {
  polling: {
    interval: 300,
    params: { timeout: 10 },
  },
});

bot.onText(/\/start/, (msg) => {
  bot.sendMessage(msg.chat.id, 'Commerce bot is online.');
});

bot.on('polling_error', (err) => {
  console.error('Polling error:', err.code || err.name, err.message);
});

process.on('unhandledRejection', (reason) => {
  console.error('Unhandled rejection:', reason);
});

const shutdown = (signal) => {
  console.log(`Received ${signal}, stopping polling...`);
  bot.stopPolling()
    .then(() => process.exit(0))
    .catch(() => process.exit(1));
};

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));

console.log('Commerce bot started...');
