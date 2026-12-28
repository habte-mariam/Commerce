require('dotenv').config();

const botToken = process.env.BOT_TOKEN;
if (!botToken) {
  console.error('Missing BOT_TOKEN in environment');
  process.exit(1);
}

const adminIds = (process.env.ADMIN_IDS || '')
  .split(',')
  .map((id) => id.trim())
  .filter(Boolean);

module.exports = {
  botToken,
  adminIds,
  isAdmin: (userId) => adminIds.includes(String(userId)),
};
