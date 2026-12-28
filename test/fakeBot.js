'use strict';

/**
 * In-memory stand-in for node-telegram-bot-api, so the flows run without Telegram.
 * It also enforces the Telegram limits that are easy to break.
 */
const assert = require('node:assert/strict');

function checkText(text, limit) {
  assert.ok(text.length > 0, 'empty message');
  const open = [];
  const plain = text.replace(/<(\/?)(b|i|code|a)(?: href="[^"]*")?>/g, (match, slash, tag) => {
    if (slash) assert.equal(open.pop(), tag, `unbalanced HTML in: ${text}`);
    else open.push(tag);
    return '';
  });
  assert.equal(open.length, 0, `unclosed HTML in: ${text}`);
  assert.ok(!plain.includes('<'), `unescaped "<" in: ${text}`);
  assert.ok(plain.length <= limit, `message too long (${plain.length})`);
}

function checkMarkup(markup) {
  for (const row of markup?.inline_keyboard || []) {
    for (const button of row) {
      assert.ok(button.text, 'button without a label');
      assert.ok(Buffer.byteLength(button.callback_data) <= 64, `callback too long: ${button.callback_data}`);
    }
  }
}

class FakeBot {
  constructor() {
    this.handlers = {};
    this.log = [];
    this.answers = [];
    this.messages = new Map();
    this.counter = 0;
  }

  on(event, handler) {
    this.handlers[event] = handler;
  }

  _record(chatId, message, text, options) {
    checkText(text, message.text === undefined ? 1024 : 4096);
    checkMarkup(options.reply_markup);
    this.messages.set(message.message_id, message);
    this.log.push({ chatId, text, message, options });
    return Promise.resolve(message);
  }

  _new(chatId, content, options) {
    const inline = options.reply_markup?.inline_keyboard ? options.reply_markup : undefined;
    return { message_id: ++this.counter, chat: { id: chatId, type: 'private' }, ...content, reply_markup: inline };
  }

  sendMessage(chatId, text, options = {}) {
    return this._record(chatId, this._new(chatId, { text }, options), text, options);
  }

  sendPhoto(chatId, fileId, options = {}) {
    const content = { photo: [{ file_id: fileId }], caption: options.caption };
    return this._record(chatId, this._new(chatId, content, options), options.caption, options);
  }

  sendDocument(chatId, fileId, options = {}) {
    const content = { document: { file_id: fileId }, caption: options.caption };
    return this._record(chatId, this._new(chatId, content, options), options.caption, options);
  }

  async editMessageText(text, options) {
    const old = this.messages.get(options.message_id);
    if (!old || old.text === undefined) throw new Error('there is no text in the message to edit');
    const message = { ...old, text, reply_markup: options.reply_markup };
    return this._record(options.chat_id, message, text, options);
  }

  async editMessageReplyMarkup(markup, options) {
    const message = this.messages.get(options.message_id);
    if (message) message.reply_markup = markup;
  }

  async deleteMessage(chatId, messageId) {
    this.messages.delete(messageId);
  }

  async answerCallbackQuery(id, options) {
    this.answers.push(options);
  }

  // ---------- test helpers ----------

  say(userId, content, extra = {}) {
    const body = typeof content === 'string' ? { text: content } : content;
    return this.handlers.message({
      message_id: ++this.counter,
      from: { id: userId, first_name: `User${userId}`, username: `user${userId}` },
      chat: { id: userId, type: 'private' },
      ...body,
      ...extra,
    });
  }

  /** All buttons still visible in a chat, newest message first. */
  buttons(chatId) {
    return [...this.messages.values()]
      .filter((m) => m.chat.id === chatId && m.reply_markup?.inline_keyboard)
      .sort((a, b) => b.message_id - a.message_id)
      .flatMap((message) => message.reply_markup.inline_keyboard.flat().map((b) => ({ ...b, message })));
  }

  /** Taps a button the user can actually see; `wanted` matches its data or label. */
  press(userId, wanted) {
    const found = this.buttons(userId).find((b) =>
      wanted instanceof RegExp ? wanted.test(b.callback_data) || wanted.test(b.text) : b.callback_data === wanted
    );
    assert.ok(found, `user ${userId} has no button ${wanted}`);
    return this.raw(userId, found.callback_data, found.message);
  }

  /** Sends any callback data, as a modified client or an old button could. */
  raw(userId, data, message = { message_id: ++this.counter, chat: { id: userId, type: 'private' }, text: 'x' }) {
    return this.handlers.callback_query({
      id: String(++this.counter),
      from: { id: userId, username: `user${userId}` },
      message,
      data,
    });
  }

  last(chatId) {
    return this.log.filter((entry) => entry.chatId === chatId).at(-1)?.text || '';
  }

  toast() {
    return this.answers.at(-1)?.text || '';
  }
}

module.exports = FakeBot;
