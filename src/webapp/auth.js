'use strict';
const crypto = require('node:crypto');

function verifyInitData(initData, botToken, { maxAgeSec = 3600, now = Date.now() } = {}) {
  if (!botToken || typeof initData !== 'string' || !initData) return null;
  const params = new URLSearchParams(initData);
  const hash = params.get('hash');
  if (!/^[a-f0-9]{64}$/.test(hash || '')) return null;
  params.delete('hash');
  const keys = [...params.keys()];
  if (new Set(keys).size !== keys.length) return null;
  const check = keys.sort().map((k) => `${k}=${params.get(k)}`).join('\n');
  const secret = crypto.createHmac('sha256', 'WebAppData').update(botToken).digest();
  const expected = crypto.createHmac('sha256', secret).update(check).digest();
  if (!crypto.timingSafeEqual(expected, Buffer.from(hash, 'hex'))) return null;
  const age = now / 1000 - Number(params.get('auth_date'));
  if (!(age >= -60 && age <= maxAgeSec)) return null;
  try {
    const user = JSON.parse(params.get('user'));
    return Number.isSafeInteger(user?.id) ? user : null;
  } catch {
    return null;
  }
}

// Expects the header "Authorization: tma <Telegram.WebApp.initData>".
function authenticate(req, { botToken, adminIds = [], env = process.env }) {
  const [scheme, ...rest] = String(req.headers.authorization || '').split(' ');
  let user = scheme === 'tma' ? verifyInitData(rest.join(' '), botToken) : null;
  const devMock = env.NODE_ENV !== 'production' && !env.RENDER && env.WEBAPP_DEV_MOCK === 'true';
  if (!user && devMock && scheme === 'dev' && /^\d+$/.test(rest[0] || '')) {
    user = { id: Number(rest[0]), first_name: 'Dev' };
  }
  if (!user) return null;
  return { user, isAdmin: adminIds.map(String).includes(String(user.id)) };
}

module.exports = { verifyInitData, authenticate };
