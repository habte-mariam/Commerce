'use strict';

/** Routes Telegram updates to handlers. Kept apart from index.js so it can be tested. */

const start = require('./handlers/start');
const catalog = require('./handlers/catalog');
const cart = require('./handlers/cart');
const order = require('./handlers/order');
const myOrders = require('./handlers/myOrders');
const admin = require('./handlers/admin');
const adminProducts = require('./handlers/adminProducts');
const { MENU, mainMenu } = require('./utils/keyboards');
const { createUi } = require('./utils/ui');
const { logError } = require('./utils/log');

const MENU_COMMANDS = {
  [MENU.catalog]: 'catalog',
  [MENU.search]: 'search',
  [MENU.cart]: 'cart',
  [MENU.orders]: 'myorders',
  [MENU.help]: 'help',
  [MENU.admin]: 'admin',
};
const ADMIN_COMMANDS = ['admin', 'orders', 'setstatus', 'addproduct', 'delproduct'];

const errorText = (error) => {
  const { name, available } = error.details || {};
  return (
    {
      OUT_OF_STOCK: available ? `Only ${available} of ${name} left.` : 'Sorry, this item is out of stock.',
      UNAVAILABLE: 'That item is no longer available.',
      CART_FULL: 'Your cart is full.',
      NOT_FOUND: 'Order not found.',
      NOT_ALLOWED: 'That is not possible for this order now.',
      BAD_TRANSITION: 'That status change is not allowed.',
    }[error.code] || 'Something went wrong. Please try again.'
  );
};

function attach(bot, store, config, { dedupeMs = 800 } = {}) {
  const app = { bot, store, config, ui: createUi(bot, config) };
  const queues = new Map();
  const recentTaps = new Map();

  /** One update at a time per user, so two quick taps cannot race each other. */
  function inOrder(userId, task) {
    const run = (queues.get(userId) || Promise.resolve()).then(task, task);
    queues.set(userId, run);
    const done = () => {
      if (queues.get(userId) === run) queues.delete(userId);
    };
    run.then(done, done);
    return run;
  }

  async function command(msg, name, args) {
    const userId = msg.from.id;
    const chatId = msg.chat.id;
    const target = { chatId };
    if (ADMIN_COMMANDS.includes(name) && !config.isAdmin(userId)) {
      return app.ui.send(chatId, { text: '⛔ Admins only.' });
    }
    switch (name) {
      case 'start': return start.start(app, msg);
      case 'help': return start.help(app, msg);
      case 'myid': return start.myId(app, msg);
      case 'catalog': return catalog.categories(app, target);
      case 'search': return catalog.search(app, userId, target, args);
      case 'cart': return cart.view(app, userId, target);
      case 'myorders': return myOrders.list(app, userId, target);
      case 'cancel':
        return app.ui.send(chatId, { text: 'Cancelled.', keyboard: mainMenu(config.isAdmin(userId)) });
      case 'admin': return admin.menu(app, target);
      case 'orders': return admin.orders(app, target, args.trim().toLowerCase() || 'pending');
      case 'setstatus': return admin.setStatusCommand(app, chatId, args);
      case 'addproduct': return adminProducts.addCommand(app, userId, chatId, args);
      case 'delproduct': return adminProducts.deleteCommand(app, chatId, args);
      default: return start.help(app, msg);
    }
  }

  async function message(msg) {
    const userId = msg.from.id;
    const text = (msg.text || '').trim();
    const match = /^\/([a-z_]+)(?:@\w+)?(?:\s+([\s\S]*))?$/i.exec(text);
    const menu = Object.hasOwn(MENU_COMMANDS, text) ? MENU_COMMANDS[text] : null;

    // A command or menu button always leaves the current step.
    if (match || menu) {
      await store.clearSession(userId);
      return command(msg, menu || match[1].toLowerCase(), match?.[2] || '');
    }

    const session = await store.getSession(userId);
    switch (session?.flow) {
      case 'checkout': return order.onMessage(app, msg, session);
      case 'receipt': return myOrders.onReceipt(app, msg, session);
      case 'search': return catalog.search(app, userId, { chatId: msg.chat.id }, text);
      case 'admin_add':
      case 'admin_edit':
        if (config.isAdmin(userId)) return adminProducts.onMessage(app, msg, session);
        return store.clearSession(userId);
      default:
        return app.ui.send(msg.chat.id, {
          text: msg.photo || msg.document
            ? 'To send a payment receipt, open 📦 My Orders and tap “Upload receipt”.'
            : 'Please use the menu below, or send /help.',
          keyboard: mainMenu(config.isAdmin(userId)),
        });
    }
  }

  function adminTap(query, target, [action, a, b, c]) {
    const userId = query.from.id;
    switch (action) {
      case 'menu': return admin.menu(app, target);
      case 'stats': return admin.stats(app, target);
      case 'ol': return admin.orders(app, target, a, Number(b));
      case 'o': return admin.orderDetail(app, target, a);
      case 'xc': return admin.askCancel(app, target, a);
      case 'st': return admin.setStatus(app, target, a, b);
      case 'rv': return admin.review(app, target, a, Number(b), c === '1');
      case 'rc': return admin.viewReceipt(app, target, a);
      case 'pl': return adminProducts.list(app, target, Number(a));
      case 'p': return adminProducts.detail(app, target, a);
      case 'pe': return adminProducts.startEdit(app, userId, target, a, b);
      case 'pd': return adminProducts.askDelete(app, target, a);
      case 'pdok': return adminProducts.remove(app, target, a);
      case 'add': return adminProducts.startAdd(app, userId, target.chatId);
      case 'cat': return adminProducts.pickCategory(app, userId, target, a);
      case 'skip': return adminProducts.skip(app, userId, target);
      case 'save': return adminProducts.save(app, userId, target);
      case 'abort': return adminProducts.abort(app, userId, target);
      default: return undefined;
    }
  }

  async function tap(query) {
    const userId = query.from.id;
    const target = { chatId: query.message.chat.id, message: query.message };
    const [scope, ...rest] = String(query.data).split(':');
    const [a, b, c] = rest;

    switch (scope) {
      case 'a':
        if (!config.isAdmin(userId)) return { text: '⛔ Admins only.', alert: true };
        return adminTap(query, target, rest);
      case 'cat':
        return a === 'p' ? catalog.products(app, target, b, Number(c)) : catalog.categories(app, target);
      case 'p': return catalog.detail(app, target, a, b, Number(c));
      case 's': return catalog.results(app, userId, target, Number(a));
      case 'oos': return 'This item is out of stock.';
      case 'c':
        if (a === 'add') return cart.add(app, userId, b);
        if (a === 'set') return cart.setQty(app, userId, target, b, Number(c));
        if (a === 'clear') return cart.askClear(app, target);
        if (a === 'clearok') return cart.clear(app, userId, target);
        return cart.view(app, userId, target);
      case 'co':
        if (a === 'start') return order.start(app, userId, target);
        if (a === 'skip') return order.skipNote(app, userId, target);
        if (a === 'pay') return order.choosePayment(app, userId, target, b);
        if (a === 'confirm') return order.confirm(app, query.from, target, b);
        return order.cancel(app, userId, target);
      case 'o':
        if (a === 'list') return myOrders.list(app, userId, target, Number(b));
        if (a === 'v') return myOrders.detail(app, userId, target, b);
        if (a === 'rc') return myOrders.askReceipt(app, userId, target, b);
        if (a === 'x') return myOrders.askCancel(app, userId, target, b);
        if (a === 'xok') return myOrders.cancel(app, userId, target, b);
        return undefined;
      default: return undefined;
    }
  }

  /** Telegram shows a spinner until every button tap is answered. */
  const answer = (query, reply) => {
    let options = {};
    if (typeof reply === 'string') options = { text: reply };
    else if (reply?.alert) options = { text: reply.text, show_alert: true };
    return bot.answerCallbackQuery(query.id, options).catch((error) => logError('answerCallbackQuery', error));
  };

  function isDuplicate(query) {
    const now = Date.now();
    const key = `${query.from.id}:${query.message.message_id}:${query.data}`;
    const last = recentTaps.get(key);
    recentTaps.set(key, now);
    if (recentTaps.size > 1000) {
      for (const [k, time] of recentTaps) if (now - time > dedupeMs) recentTaps.delete(k);
    }
    return dedupeMs > 0 && last !== undefined && now - last < dedupeMs;
  }

  bot.on('message', (msg) => {
    // Private chats only: carts and addresses must not appear in groups.
    if (!msg.from || msg.chat.type !== 'private') return undefined;
    return inOrder(msg.from.id, () => message(msg)).catch(async (error) => {
      if (error.name !== 'ShopError') logError('Message handler', error);
      await app.ui.safeSend(msg.chat.id, {
        text: error.name === 'ShopError' ? errorText(error) : 'Something went wrong. Please try again.',
      });
    });
  });

  bot.on('callback_query', (query) => {
    if (!query.message || query.message.chat.type !== 'private') return answer(query);
    if (isDuplicate(query)) return answer(query);
    return inOrder(query.from.id, () => tap(query))
      .then((reply) => answer(query, typeof reply === 'string' || reply?.alert ? reply : undefined))
      .catch((error) => {
        if (error.name !== 'ShopError') logError(`Button ${query.data}`, error);
        return answer(query, { text: errorText(error), alert: true });
      });
  });

  return {
    /** Resolves when every queued update has finished (used on shutdown). */
    idle: () => Promise.allSettled([...queues.values()]),
  };
}

module.exports = { attach };
