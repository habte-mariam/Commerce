'use strict';

/** Checkout: name → phone → address → note → payment → review → confirm. */

const crypto = require('crypto');
const { btn, inline, mainMenu, contactKeyboard } = require('../utils/keyboards');
const { esc, money, itemLines, orderText, METHOD_LABELS } = require('../utils/format');
const validate = require('../utils/validate');
const cartHandler = require('./cart');
const myOrders = require('./myOrders');

const CANCEL_HINT = '\n\nSend /cancel to stop.';

async function start(app, userId, target) {
  const cart = await cartHandler.loadCart(app, userId);
  if (!cart.items.length) return cartHandler.view(app, userId, target);
  const short = cart.items.find((i) => i.qty > i.product.stock);
  if (short) {
    return cartHandler.view(app, userId, target, '⚠️ Some items exceed our stock. Update your cart first.');
  }
  await app.store.setSession(userId, {
    flow: 'checkout',
    step: 'name',
    token: crypto.randomBytes(8).toString('hex'),
    data: {},
  });
  return app.ui.send(target.chatId, { text: `<b>Step 1 of 5</b>\nWhat is your full name?${CANCEL_HINT}` });
}

const paymentScreen = (app) => ({
  text: '<b>Step 5 of 5</b>\nHow would you like to pay?',
  keyboard: inline([
    ...app.config.paymentMethods().map((m) => [btn(METHOD_LABELS[m], `co:pay:${m}`)]),
    [btn('✖️ Cancel checkout', 'co:cancel')],
  ]),
});

async function onMessage(app, msg, session) {
  const userId = msg.from.id;
  const chatId = msg.chat.id;
  const reply = (text, keyboard) => app.ui.send(chatId, { text, keyboard });
  const next = async (step) => {
    session.step = step;
    await app.store.setSession(userId, session);
  };

  switch (session.step) {
    case 'name': {
      const name = validate.validateName(msg.text);
      if (!name) return reply('Please type your full name (2–60 characters).');
      session.data.name = name;
      await next('phone');
      return reply(
        '<b>Step 2 of 5</b>\nYour phone number? Type it (e.g. 0912345678) or tap the button.',
        contactKeyboard()
      );
    }
    case 'phone': {
      const shared = msg.contact?.phone_number?.replace(/^(?!\+)/, '+');
      const phone = validate.normalizePhone(shared || msg.text);
      if (!phone) return reply('That number is not valid. Use 09XXXXXXXX, 07XXXXXXXX or +251XXXXXXXXX.');
      session.data.phone = phone;
      await next('address');
      return reply('<b>Step 3 of 5</b>\nDelivery address? (area, landmark, house)', mainMenu(app.config.isAdmin(userId)));
    }
    case 'address': {
      const address = validate.validateAddress(msg.text);
      if (!address) return reply('Please type a clearer address (5–200 characters).');
      session.data.address = address;
      await next('note');
      return reply('<b>Step 4 of 5</b>\nAny note for your order? Type it, or skip.', inline([[btn('Skip', 'co:skip')]]));
    }
    case 'note': {
      const note = validate.validateNote(msg.text);
      if (!note) return reply('Please keep the note under 300 characters, or tap Skip.');
      session.data.note = note;
      await next('payment');
      return app.ui.send(chatId, paymentScreen(app));
    }
    default:
      return reply('Please use the buttons above, or send /cancel.');
  }
}

const expired = 'This checkout has expired. Check 📦 My Orders.';

async function skipNote(app, userId, target) {
  const session = await app.store.getSession(userId);
  if (session?.flow !== 'checkout' || session.step !== 'note') return expired;
  session.data.note = '';
  session.step = 'payment';
  await app.store.setSession(userId, session);
  await app.ui.show(target, paymentScreen(app));
  return undefined;
}

async function review(app, userId, target, session, notice = '') {
  const cart = await cartHandler.loadCart(app, userId);
  if (!cart.items.length) {
    await app.store.clearSession(userId);
    return cartHandler.view(app, userId, target);
  }
  session.step = 'review';
  session.data.expectedTotalCents = cart.totalCents;
  await app.store.setSession(userId, session);

  const items = cart.items.map((i) => ({ name: i.product.name, priceCents: i.product.priceCents, qty: i.qty }));
  const { name, phone, address, note, paymentMethod } = session.data;
  return app.ui.show(target, {
    text: [
      notice,
      '<b>Please check your order</b>',
      '',
      itemLines(items),
      '',
      `<b>Total: ${money(cart.totalCents)}</b>`,
      '',
      `👤 ${esc(name)}`,
      `📞 ${esc(phone)}`,
      `📍 ${esc(address)}`,
      note ? `📝 ${esc(note)}` : null,
      `💳 ${METHOD_LABELS[paymentMethod]}`,
    ]
      .filter((line, i) => line !== null && !(i === 0 && !line))
      .join('\n'),
    keyboard: inline([
      [btn('✅ Confirm order', `co:confirm:${session.token}`)],
      [btn('✖️ Cancel checkout', 'co:cancel')],
    ]),
  });
}

async function choosePayment(app, userId, target, method) {
  const session = await app.store.getSession(userId);
  if (session?.flow !== 'checkout' || !['payment', 'review'].includes(session.step)) return expired;
  if (!app.config.paymentMethods().includes(method)) return 'That payment method is not available.';
  session.data.paymentMethod = method;
  await review(app, userId, target, session);
  return undefined;
}

async function confirm(app, user, target, token) {
  const session = await app.store.getSession(user.id);
  if (session?.flow !== 'checkout' || session.step !== 'review' || session.token !== token) return expired;

  let result;
  try {
    result = await app.store.createOrder({
      ...session.data,
      token,
      userId: user.id,
      username: user.username,
    });
  } catch (error) {
    if (error.code === 'PRICE_CHANGED') {
      await review(app, user.id, target, session, '⚠️ Your total changed. Please check it again.\n');
      return undefined;
    }
    if (['OUT_OF_STOCK', 'UNAVAILABLE', 'EMPTY_CART'].includes(error.code)) {
      await app.store.clearSession(user.id);
      await cartHandler.view(app, user.id, target, '⚠️ Stock changed before you confirmed. Please check your cart.');
      return undefined;
    }
    throw error;
  }
  await app.store.clearSession(user.id);
  const { order, created } = result;
  if (!created) return 'This order was already placed.';

  await app.ui.show(target, { text: `🎉 <b>Order placed!</b>\n\n${orderText(order)}` });
  if (order.paymentMethod !== 'cod') await myOrders.requestReceipt(app, user.id, target.chatId, order);
  await app.ui.notifyAdmins({
    text: `🔔 <b>New order</b>\n\n${orderText(order, { admin: true })}`,
    keyboard: inline([[btn('Open order', `a:o:${order.id}`)]]),
  });
  return 'Order placed ✅';
}

async function cancel(app, userId, target) {
  await app.store.clearSession(userId);
  await app.ui.show(target, { text: 'Checkout cancelled. Your cart is still saved.' });
}

module.exports = { start, onMessage, skipNote, choosePayment, confirm, cancel };
