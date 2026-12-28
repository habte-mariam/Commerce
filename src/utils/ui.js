'use strict';

/**
 * Thin wrapper around the Telegram client. A "screen" is { text, photoId?, keyboard? }
 * and a "target" is { chatId, message? } where `message` is set for button taps.
 */
const { logError } = require('./log');

function createUi(bot, config) {
  const options = (screen) => ({
    parse_mode: 'HTML',
    ...(screen.keyboard ? { reply_markup: screen.keyboard } : {}),
  });

  async function send(chatId, screen) {
    if (screen.photoId) {
      try {
        return await bot.sendPhoto(chatId, screen.photoId, { caption: screen.text, ...options(screen) });
      } catch (error) {
        logError('Could not send photo', error);
      }
    }
    return bot.sendMessage(chatId, screen.text, options(screen));
  }

  /** Edits the tapped message when possible, otherwise replaces it. */
  async function show({ chatId, message }, screen) {
    if (message && !screen.photoId && message.text !== undefined) {
      try {
        return await bot.editMessageText(screen.text, {
          chat_id: chatId,
          message_id: message.message_id,
          ...options(screen),
        });
      } catch (error) {
        if (/message is not modified/i.test(error.message)) return null;
      }
    } else if (message) {
      await bot.deleteMessage(chatId, message.message_id).catch(() => {});
    }
    return send(chatId, screen);
  }

  /** For notifications: a user who blocked the bot must not break the current action. */
  const safeSend = (chatId, screen) =>
    send(chatId, screen).catch((error) => {
      logError(`Could not message ${chatId}`, error);
      return null;
    });

  const sendFile = (chatId, file, screen) => {
    const method = file.type === 'photo' ? 'sendPhoto' : 'sendDocument';
    return bot[method](chatId, file.fileId, { caption: screen.text, ...options(screen) }).catch((error) => {
      logError(`Could not send file to ${chatId}`, error);
      return null;
    });
  };

  const notifyAdmins = (screen) => Promise.all(config.ADMIN_IDS.map((id) => safeSend(id, screen)));

  const removeButtons = ({ chatId, message }) =>
    bot
      .editMessageReplyMarkup({ inline_keyboard: [] }, { chat_id: chatId, message_id: message.message_id })
      .catch(() => {});

  return { send, show, safeSend, sendFile, notifyAdmins, removeButtons };
}

module.exports = { createUi };
