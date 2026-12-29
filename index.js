'use strict';

require('dotenv').config();

const TelegramBot = require('node-telegram-bot-api');
const config = require('./src/config');
const { createStore } = require('./src/db');
const { attach } = require('./src/bot');
const { startHealthServer } = require('./src/health');
const { createApi } = require('./src/webapp/api');
const { createUi } = require('./src/utils/ui');
const { createConflictHandler } = require('./src/polling');
const { logError } = require('./src/utils/log');

process.on('unhandledRejection', (reason) => logError('Unhandled rejection', reason));
process.on('uncaughtException', (error) => {
  // The process state is unknown here: exit and let the host restart it.
  logError('Uncaught exception', error);
  process.exit(1);
});

const COMMANDS = [
  { command: 'start', description: 'Open the shop' },
  { command: 'catalog', description: 'Browse products' },
  { command: 'search', description: 'Search products' },
  { command: 'cart', description: 'View your cart' },
  { command: 'myorders', description: 'Track your orders' },
  { command: 'cancel', description: 'Stop the current step' },
  { command: 'help', description: 'How to shop' },
];

async function main() {
  if (!config.BOT_TOKEN) throw new Error('BOT_TOKEN is missing. Copy .env.example to .env and fill it in.');
  if (!config.ADMIN_IDS.length) console.warn('ADMIN_IDS is empty: nobody can use /admin. Send /myid to the bot.');

  let api;
  const server = config.PORT ? startHealthServer(config.PORT, () => api) : null;
  const store = createStore(config);
  await store.init();
  console.log(`Storage: ${config.DATABASE_URL ? 'PostgreSQL (connected)' : config.DB_FILE}`);
  if (!config.DATABASE_URL && process.env.RENDER) {
    console.warn('WARNING: DATABASE_URL is not set. This file is ephemeral on Render free: orders and products are lost on restart or deploy.');
  }

  const bot = new TelegramBot(config.BOT_TOKEN, {
    filepath: false,
    polling: { autoStart: false, params: { timeout: 30 } },
  });
  const router = attach(bot, store, config);
  api = createApi({ store, config, bot, ui: createUi(bot, config) });

  const conflicts = createConflictHandler(bot);

  bot.on('polling_error', (error) => {
    const status = error.response?.statusCode;
    if (status === 401 || status === 404) {
      logError('Telegram rejected BOT_TOKEN', error);
      process.exit(1);
    }
    if (status === 409) {
      conflicts.conflict();
      return;
    }
    // Network problems are retried automatically by the library.
    logError('Polling error', error);
  });
  bot.on('error', (error) => logError('Bot error', error));

  await bot.deleteWebHook().catch((error) => logError('deleteWebHook', error));
  await bot.startPolling();
  bot.setMyCommands(COMMANDS).catch((error) => logError('setMyCommands', error));
  console.log(`${config.SHOP_NAME} bot is running.`);

  let stopping = false;
  const shutdown = async (signal) => {
    if (stopping) return;
    stopping = true;
    conflicts.stop();
    console.log(`${signal} received, shutting down…`);
    setTimeout(() => process.exit(0), 8000).unref();
    try {
      await bot.stopPolling({ cancel: true });
      await router.idle();
      await store.close();
      server?.close();
    } catch (error) {
      logError('Shutdown', error);
    }
    process.exit(0);
  };
  process.once('SIGINT', () => shutdown('SIGINT'));
  process.once('SIGTERM', () => shutdown('SIGTERM'));
}

main().catch((error) => {
  logError('Startup failed', error);
  process.exit(1);
});
