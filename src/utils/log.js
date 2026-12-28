'use strict';

/** Keeps the bot token and database password out of logs. */
const redact = (text) =>
  String(text)
    .replace(/\d{6,}:[A-Za-z0-9_-]{30,}/g, '<bot-token>')
    .replace(/postgres(?:ql)?:\/\/[^\s@]+@/g, 'postgres://<credentials>@');

const logError = (label, error) =>
  console.error(`[${new Date().toISOString()}] ${label}:`, redact(error?.stack || error?.message || error));

module.exports = { redact, logError };
