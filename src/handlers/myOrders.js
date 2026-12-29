'use strict';

/** Customer order tracking, receipt upload and cancellation. */

const { canUploadReceipt, isCustomerCancellable } = require('../db/rules');
const { btn, inline, pager } = require('../utils/keyboards');
const { esc, money, orderText, STATUS_LABELS, METHOD_LABELS } = require('../utils/format');

async function list(app, userId, target, page = 0) {
  const result = await app.store.listOrders({ userId, page, pageSize: app.config.PAGE_SIZE });
  if (!result.total) return app.ui.show(target, { text: '📦 You have no orders yet.' });
  return app.ui.show(target, {
    text: `📦 <b>Your orders</b> (${result.total})`,
    keyboard: inline([
      ...result.items.map((o) => [
        btn(`${STATUS_LABELS[o.status]} · ${o.id} · ${money(o.totalCents)}`, `o:v:${o.id}`),
      ]),
      pager(result.page, result.pages, (p) => `o:list:${p}`),
    ]),
  });
}

async function findOwn(app, userId, id) {
  const order = await app.store.getOrder(id);
  return order && order.userId === userId ? order : null;
}

async function detail(app, userId, target, id) {
  const order = await findOwn(app, userId, id);
  if (!order) return 'Order not found.';
  await app.ui.show(target, {
    text: orderText(order),
    keyboard: inline([
      canUploadReceipt(order) && order.paymentStatus !== 'awaiting_review'
        ? [btn('📎 Upload receipt', `o:rc:${order.id}`)]
        : null,
      isCustomerCancellable(order) ? [btn('✖️ Cancel order', `o:x:${order.id}`)] : null,
      [btn('⬅️ My orders', 'o:list:0')],
    ]),
  });
  return undefined;
}

async function requestReceipt(app, userId, chatId, order) {
  await app.store.setSession(userId, { flow: 'receipt', orderId: order.id });
  return app.ui.send(chatId, {
    text: [
      `💳 <b>Pay ${money(order.totalCents)} by ${METHOD_LABELS[order.paymentMethod]}</b>`,
      '',
      esc(app.config.PAYMENT_DETAILS[order.paymentMethod] || 'Ask the shop for payment details.'),
      '',
      `Reference: <code>${esc(order.id)}</code>`,
      '',
      'Then send the receipt screenshot here. /cancel to send it later from 📦 My Orders.',
    ].join('\n'),
  });
}

async function askReceipt(app, userId, target, id) {
  const order = await findOwn(app, userId, id);
  if (!order || !canUploadReceipt(order)) return 'This order does not need a receipt now.';
  await requestReceipt(app, userId, target.chatId, order);
  return undefined;
}

const reviewKeyboard = (order) =>
  inline([
    [
      btn('✅ Approve', `a:rv:${order.id}:${order.receiptRev}:1`),
      btn('❌ Reject', `a:rv:${order.id}:${order.receiptRev}:0`),
    ],
    [btn('Open order', `a:o:${order.id}`)],
  ]);

const receiptCaption = (order, duplicateOf) =>
  [
    `💳 <b>Receipt for ${esc(order.id)}</b>`,
    `${esc(order.name)} · ${esc(order.phone)}`,
    `${METHOD_LABELS[order.paymentMethod]} · <b>${money(order.totalCents)}</b>`,
    duplicateOf ? `⚠️ The same image was already used on ${esc(duplicateOf)}` : null,
    'Check that the money arrived before approving.',
  ]
    .filter(Boolean)
    .join('\n');

async function onReceipt(app, msg, session) {
  const userId = msg.from.id;
  const chatId = msg.chat.id;
  const photo = msg.photo?.[msg.photo.length - 1];
  const document = /^(image\/|application\/pdf)/.test(msg.document?.mime_type || '') ? msg.document : null;
  const file = photo || document;
  if (!file) {
    return app.ui.send(chatId, {
      text: 'Please send the receipt as a photo or PDF, or /cancel to do it later.',
    });
  }

  const receipt = { fileId: file.file_id, uniqueId: file.file_unique_id, type: photo ? 'photo' : 'document' };
  let result;
  try {
    result = await app.store.attachReceipt(session.orderId, userId, receipt);
  } catch (error) {
    if (error.name !== 'ShopError') throw error;
    await app.store.clearSession(userId);
    return app.ui.send(chatId, { text: 'That order no longer accepts a receipt. See 📦 My Orders.' });
  }
  await app.store.clearSession(userId);
  const { order, duplicateOf } = result;

  await app.ui.send(chatId, { text: `✅ Receipt received for ${esc(order.id)}. We will check it soon.` });
  return announceReceipt(app, order, receipt, duplicateOf);
}

function announceReceipt(app, order, receipt, duplicateOf) {
  const screen = { text: receiptCaption(order, duplicateOf), keyboard: reviewKeyboard(order) };
  return Promise.all(app.config.ADMIN_IDS.map((id) => app.ui.sendFile(id, receipt, screen)));
}

async function askCancel(app, userId, target, id) {
  const order = await findOwn(app, userId, id);
  if (!order || !isCustomerCancellable(order)) return 'This order can no longer be cancelled.';
  await app.ui.show(target, {
    text: `Cancel order <b>${esc(order.id)}</b>?`,
    keyboard: inline([[btn('Yes, cancel', `o:xok:${order.id}`), btn('No', `o:v:${order.id}`)]]),
  });
  return undefined;
}

async function cancel(app, userId, target, id) {
  const { changed } = await app.store.setOrderStatus(id, 'cancelled', { byUserId: userId });
  await detail(app, userId, target, id);
  if (changed) await app.ui.notifyAdmins({ text: `❌ Customer cancelled order ${esc(id)}.` });
  return 'Order cancelled.';
}

module.exports = {
  announceReceipt,
  list,
  detail,
  requestReceipt,
  askReceipt,
  onReceipt,
  askCancel,
  cancel,
  reviewKeyboard,
  receiptCaption,
};
