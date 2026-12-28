'use strict';

const config = require('../config');

const STATUS_LABELS = {
  pending: '⏳ Pending',
  confirmed: '✅ Confirmed',
  delivered: '📦 Delivered',
  cancelled: '❌ Cancelled',
};
const PAYMENT_LABELS = {
  unpaid: 'Pay on delivery',
  awaiting_receipt: 'Waiting for receipt',
  awaiting_review: 'Receipt under review',
  approved: 'Paid',
  rejected: 'Receipt rejected',
};
const METHOD_LABELS = { cod: 'Cash on Delivery', telebirr: 'Telebirr', bank: 'Bank Transfer' };

const esc = (value) =>
  String(value ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

const money = (cents) =>
  `${(cents / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${config.CURRENCY}`;

const truncate = (text, max) => {
  const chars = Array.from(String(text));
  return chars.length > max ? `${chars.slice(0, max - 1).join('')}…` : String(text);
};

const formatDate = (iso) =>
  new Intl.DateTimeFormat('en-GB', {
    timeZone: config.TIME_ZONE,
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date(iso));

const stockLine = (stock) => (stock > 0 ? `✅ In stock: ${stock}` : '❌ <b>Out of stock</b>');

const productText = (p) =>
  [
    `<b>${esc(p.name)}</b>`,
    `🏷 ${esc(p.category)}`,
    `💵 <b>${money(p.priceCents)}</b>`,
    stockLine(p.stock),
    p.description ? `\n${esc(p.description)}` : null,
  ]
    .filter(Boolean)
    .join('\n');

const itemLines = (items) =>
  items
    .map((i) => `• ${esc(truncate(i.name, 40))} — ${i.qty} × ${money(i.priceCents)} = ${money(i.qty * i.priceCents)}`)
    .join('\n');

function orderText(order, { admin = false } = {}) {
  const lines = [
    `🧾 <b>Order ${esc(order.id)}</b>`,
    `Status: ${STATUS_LABELS[order.status]}`,
    `Payment: ${METHOD_LABELS[order.paymentMethod] || order.paymentMethod} — ${PAYMENT_LABELS[order.paymentStatus]}`,
    `Date: ${formatDate(order.createdAt)}`,
    '',
    itemLines(order.items.slice(0, 30)),
    '',
    `<b>Total: ${money(order.totalCents)}</b>`,
    '',
    `👤 ${esc(order.name)}`,
    `📞 ${esc(order.phone)}`,
    `📍 ${esc(truncate(order.address, 200))}`,
  ];
  if (order.note) lines.push(`📝 ${esc(truncate(order.note, 300))}`);
  if (admin) {
    const user = order.username ? `@${esc(order.username)}` : 'no username';
    lines.push(`🆔 <a href="tg://user?id=${order.userId}">${order.userId}</a> (${user})`);
  }
  return lines.join('\n');
}

module.exports = {
  STATUS_LABELS,
  METHOD_LABELS,
  esc,
  money,
  truncate,
  formatDate,
  productText,
  itemLines,
  orderText,
};
