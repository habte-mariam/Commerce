'use strict';

const { mainMenu } = require('../utils/keyboards');
const { esc } = require('../utils/format');

const HELP = [
  '<b>How to shop</b>',
  '1. Browse 🛍 Catalog or 🔍 Search',
  '2. Add items to your 🛒 Cart',
  '3. Tap Checkout and follow the steps',
  '4. Track it under 📦 My Orders',
  '',
  '/cancel stops whatever you are doing.',
].join('\n');

function start(app, msg) {
  const name = esc(msg.from.first_name || 'there');
  return app.ui.send(msg.chat.id, {
    text: `👋 Hello ${name}, welcome to <b>${esc(app.config.SHOP_NAME)}</b>!\n\nChoose an option below.`,
    keyboard: mainMenu(app.config.isAdmin(msg.from.id)),
  });
}

function help(app, msg) {
  return app.ui.send(msg.chat.id, { text: HELP, keyboard: mainMenu(app.config.isAdmin(msg.from.id)) });
}

function myId(app, msg) {
  return app.ui.send(msg.chat.id, { text: `Your Telegram ID: <code>${msg.from.id}</code>` });
}

module.exports = { start, help, myId };
