'use strict';

/** Admin menu, order management, payment review and sales summary. */

const { STATUSES, TRANSITIONS } = require('../db/rules');
const { btn, inline, chunk, pager } = require('../utils/keyboards');
const { esc, money, truncate, orderText, STATUS_LABELS } = require('../utils/format');
const { reviewKeyboard, receiptCaption } = require('./myOrders');

const CUSTOMER_MESSAGES = {
  confirmed: (id) => `✅ Your order ${id} is confirmed. We are preparing it.`,
  delivered: (id) => `📦 Order ${id} has been delivered. Thank you!`,
  cancelled: (id) => `❌ Order ${id} was cancelled. Contact the shop if you have questions.`,
};

async function menu(app, target) {
  const stats = await app.store.stats();
  return app.ui.show(target, {
    text: `🛠 <b>Admin panel</b>\n⏳ Pending orders: ${stats.byStatus.pending}`,
    keyboard: inline([
      [btn('➕ Add product', 'a:add'), btn('📦 Products', 'a:pl:0')],
      [btn('🧾 Orders', 'a:ol:pending:0'), btn(`💳 Receipts (${stats.awaitingReview})`, 'a:ol:review:0')],
      [btn('📊 Sales summary', 'a:stats')],
    ]),
  });
}

async function stats(app, target) {
  const s = await app.store.stats();
  return app.ui.show(target, {
    text: [
      '📊 <b>Sales summary</b>',
      '',
      `Total orders: ${s.total}`,
      ...STATUSES.map((status) => `${STATUS_LABELS[status]}: ${s.byStatus[status]}`),
      `💳 Receipts to review: ${s.awaitingReview}`,
      '',
      `<b>Revenue (money received): ${money(s.revenueCents)}</b>`,
      `Products: ${s.products} (${s.outOfStock} out of stock)`,
    ].join('\n'),
    keyboard: inline([[btn('🔄 Refresh', 'a:stats'), btn('⬅️ Menu', 'a:menu')]]),
  });
}

async function orders(app, target, filter, page = 0) {
  const review = filter === 'review';
  const status = review ? undefined : STATUSES.includes(filter) ? filter : 'pending';
  const key = review ? 'review' : status;
  const result = await app.store.listOrders({
    status,
    paymentStatus: review ? 'awaiting_review' : undefined,
    page,
    pageSize: app.config.PAGE_SIZE,
  });
  const title = review ? '💳 Receipts to review' : `${STATUS_LABELS[status]} orders`;
  return app.ui.show(target, {
    text: `<b>${title}</b> (${result.total})`,
    keyboard: inline([
      ...result.items.map((o) => [
        btn(`${o.id} · ${truncate(o.name, 14)} · ${money(o.totalCents)}`, `a:o:${o.id}`),
      ]),
      pager(result.page, result.pages, (p) => `a:ol:${key}:${p}`),
      ...chunk(STATUSES.map((s) => btn(STATUS_LABELS[s], `a:ol:${s}:0`)), 2),
      [btn('⬅️ Menu', 'a:menu')],
    ]),
  });
}

async function orderDetail(app, target, id) {
  const order = await app.store.getOrder(id);
  if (!order) return 'Order not found.';
  const next = TRANSITIONS[order.status];
  const needsReview = order.paymentStatus === 'awaiting_review' && next.length;
  await app.ui.show(target, {
    text: orderText(order, { admin: true }),
    keyboard: inline([
      needsReview ? reviewKeyboard(order).inline_keyboard[0] : null,
      order.receipt ? [btn('🧾 View receipt', `a:rc:${order.id}`)] : null,
      next.map((status) =>
        status === 'cancelled'
          ? btn('✖️ Cancel', `a:xc:${order.id}`)
          : btn(`Mark ${status}`, `a:st:${order.id}:${status}`)
      ),
      [btn('⬅️ Orders', `a:ol:${order.status}:0`), btn('🛠 Menu', 'a:menu')],
    ]),
  });
  return undefined;
}

async function askCancel(app, target, id) {
  await app.ui.show(target, {
    text: `Cancel order <b>${esc(id)}</b>? The items go back into stock.`,
    keyboard: inline([[btn('Yes, cancel it', `a:st:${id}:cancelled`), btn('No', `a:o:${id}`)]]),
  });
}

/** Changes status and tells the customer. Returns the order, or null if nothing changed. */
async function changeStatus(app, id, status) {
  const { order, changed } = await app.store.setOrderStatus(id, status);
  if (!changed) return null;
  if (order.userId) {
    await app.ui.safeSend(order.userId, { text: CUSTOMER_MESSAGES[status](esc(order.id)) });
  }
  return order;
}

const needsRefund = (order) =>
  order.status === 'cancelled' &&
  order.paymentMethod !== 'cod' &&
  ['approved', 'awaiting_review'].includes(order.paymentStatus);

async function setStatus(app, target, id, status) {
  if (!CUSTOMER_MESSAGES[status]) return 'Unknown status.';
  const order = await changeStatus(app, id, status);
  await orderDetail(app, target, id);
  if (!order) return 'No change.';
  if (needsRefund(order)) {
    return { text: 'This customer may have paid. Check and refund if needed.', alert: true };
  }
  return `Marked ${status}. Customer notified.`;
}

async function notifyReview(app, order, approve) {
  if (!order.userId) return;
  await app.ui.safeSend(order.userId, {
    text: approve
      ? `✅ Payment received. Order ${esc(order.id)} is confirmed.`
      : `⚠️ We could not verify the payment for ${esc(order.id)}. Please upload a valid receipt.`,
    keyboard: approve ? undefined : inline([[btn('📎 Upload receipt', `o:rc:${order.id}`)]]),
  });
}

async function review(app, target, id, rev, approve) {
  const { order, changed } = await app.store.reviewPayment(id, approve, rev);
  if (changed) await notifyReview(app, order, approve);
  // Receipt photos keep their image; text screens are redrawn with the new state.
  if (target.message.text === undefined) {
    await app.ui.removeButtons(target);
    await app.ui.send(target.chatId, {
      text: changed
        ? `${approve ? '✅ Approved' : '❌ Rejected'}: ${esc(order.id)}`
        : `That receipt was already handled or replaced (${esc(order.id)}).`,
      keyboard: inline([[btn('Open order', `a:o:${order.id}`)]]),
    });
  } else {
    await orderDetail(app, target, id);
  }
  return changed ? 'Saved. Customer notified.' : 'Already handled.';
}

async function viewReceipt(app, target, id) {
  const order = await app.store.getOrder(id);
  if (!order?.receipt) return 'No receipt.';
  const canReview = order.paymentStatus === 'awaiting_review' && TRANSITIONS[order.status].length;
  await app.ui.sendFile(target.chatId, order.receipt, {
    text: receiptCaption(order),
    keyboard: canReview ? reviewKeyboard(order) : undefined,
  });
  return undefined;
}

async function setStatusCommand(app, chatId, args) {
  const [rawId = '', rawStatus = ''] = args.trim().split(/\s+/);
  const id = rawId.toUpperCase();
  const status = rawStatus.toLowerCase();
  if (!id || !CUSTOMER_MESSAGES[status]) {
    return app.ui.send(chatId, {
      text: 'Usage: <code>/setstatus ORDER_ID confirmed|delivered|cancelled</code>',
    });
  }
  const order = await changeStatus(app, (await app.store.getOrder(rawId)) ? rawId : id, status);
  return app.ui.send(chatId, {
    text: order ? `✅ ${esc(order.id)} is now ${status}.` : `No change: already ${status}.`,
  });
}

module.exports = {
  changeStatus,
  notifyReview,
  menu,
  stats,
  orders,
  orderDetail,
  askCancel,
  setStatus,
  review,
  viewReceipt,
  setStatusCommand,
};
