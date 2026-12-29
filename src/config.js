'use strict';

const path = require('path');

const ROOT = path.join(__dirname, '..');

const parseIds = (value) =>
  String(value || '')
    .split(/[,\s]+/)
    .map(Number)
    .filter((id) => Number.isSafeInteger(id) && id > 0);

const multiline = (value) => String(value || '').replace(/\\n/g, '\n').trim();

const config = {
  BOT_TOKEN: String(process.env.BOT_TOKEN || '').trim(),
  ADMIN_IDS: parseIds(process.env.ADMIN_IDS),
  DATABASE_URL: String(process.env.DATABASE_URL || '').trim(),
  DB_FILE: path.resolve(ROOT, process.env.DB_FILE || 'data/commerce.json'),
  PORT: Number(process.env.PORT) || 0,
  SHOP_NAME: process.env.SHOP_NAME || 'Commerce Shop',
  CURRENCY: process.env.CURRENCY || 'ETB',
  TIME_ZONE: process.env.TIME_ZONE || 'Africa/Addis_Ababa',
  PAYMENT_DETAILS: {
    telebirr: multiline(process.env.TELEBIRR_DETAILS),
    bank: multiline(process.env.BANK_DETAILS),
  },
  PAGE_SIZE: 6,
  WEBAPP_URL: String(process.env.WEBAPP_URL || '').trim(),
};

config.isAdmin = (userId) => config.ADMIN_IDS.includes(Number(userId));

/** Cash on Delivery is always offered; the others only when payment details are set. */
config.paymentMethods = () => [
  'cod',
  ...['telebirr', 'bank'].filter((method) => config.PAYMENT_DETAILS[method]),
];

module.exports = config;
