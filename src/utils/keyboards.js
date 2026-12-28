'use strict';

const MENU = {
  catalog: '🛍 Catalog',
  search: '🔍 Search',
  cart: '🛒 Cart',
  orders: '📦 My Orders',
  help: 'ℹ️ Help',
  admin: '🛠 Admin',
};

const btn = (text, data) => ({ text, callback_data: data });

const inline = (rows) => ({ inline_keyboard: rows.filter((row) => row && row.length) });

const chunk = (items, size) =>
  Array.from({ length: Math.ceil(items.length / size) }, (_, i) => items.slice(i * size, i * size + size));

const mainMenu = (isAdmin) => ({
  keyboard: [
    [{ text: MENU.catalog }, { text: MENU.search }],
    [{ text: MENU.cart }, { text: MENU.orders }],
    isAdmin ? [{ text: MENU.help }, { text: MENU.admin }] : [{ text: MENU.help }],
  ],
  resize_keyboard: true,
});

const contactKeyboard = () => ({
  keyboard: [[{ text: '📱 Share my phone number', request_contact: true }]],
  resize_keyboard: true,
  one_time_keyboard: true,
});

/** ◀️ 2/5 ▶️ — `toData(page)` builds the callback data. */
const pager = (page, pages, toData) => {
  if (pages <= 1) return [];
  return [
    page > 0 ? btn('◀️', toData(page - 1)) : null,
    btn(`${page + 1}/${pages}`, 'noop'),
    page < pages - 1 ? btn('▶️', toData(page + 1)) : null,
  ].filter(Boolean);
};

module.exports = { MENU, btn, inline, chunk, mainMenu, contactKeyboard, pager };
