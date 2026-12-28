'use strict';

const clean = (value) => String(value ?? '').replace(/\s+/g, ' ').trim();

const between = (value, min, max) => {
  const text = clean(value);
  return text.length >= min && text.length <= max ? text : null;
};

/** Letters in any script, so Amharic names work. */
const validateName = (value) => {
  const name = between(value, 2, 60);
  return name && /\p{L}/u.test(name) ? name : null;
};

/** Ethiopian mobiles (09.., 07.., +251..) or any international number starting with +. */
const normalizePhone = (value) => {
  const phone = String(value ?? '').replace(/[\s\-().]/g, '');
  if (/^0[79]\d{8}$/.test(phone)) return `+251${phone.slice(1)}`;
  if (/^[79]\d{8}$/.test(phone)) return `+251${phone}`;
  if (/^251[79]\d{8}$/.test(phone)) return `+${phone}`;
  if (phone.startsWith('+251')) return /^\+251[79]\d{8}$/.test(phone) ? phone : null;
  return /^\+[1-9]\d{7,14}$/.test(phone) ? phone : null;
};

const validateAddress = (value) => between(value, 5, 200);
const validateNote = (value) => between(value, 1, 300);
const validateProductName = (value) => between(value, 2, 60);
const validateDescription = (value) => {
  const text = String(value ?? '').trim();
  return text.length >= 1 && text.length <= 600 ? text : null;
};
const validateCategory = (value) => between(value, 1, 30);

/** Returns santim (cents). Commas are accepted only as thousands separators. */
const parsePrice = (value) => {
  const text = clean(value);
  if (!/^(\d{1,7}|\d{1,3}(,\d{3}){1,2})(\.\d{1,2})?$/.test(text)) return null;
  const cents = Math.round(Number(text.replace(/,/g, '')) * 100);
  return cents > 0 && cents <= 999999999 ? cents : null;
};

const parseStock = (value) => {
  const text = clean(value);
  return /^\d{1,6}$/.test(text) ? Number(text) : null;
};

module.exports = {
  clean,
  validateName,
  normalizePhone,
  validateAddress,
  validateNote,
  validateProductName,
  validateDescription,
  validateCategory,
  parsePrice,
  parseStock,
};
