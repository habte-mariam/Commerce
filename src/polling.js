'use strict';

/** Backs off on 409 Conflict (two instances polling), which is normal for a moment during a deploy. */
function createConflictHandler(bot, { log = console.warn, base = 5000, max = 60000 } = {}) {
  let delay = base;
  let last = 0;
  let timer = null;
  let stopped = false;

  const restart = async () => {
    try {
      if (!stopped) await bot.startPolling();
    } catch (error) {
      log(`Could not restart polling: ${error.message}`);
    }
    timer = null;
  };

  return {
    conflict() {
      if (stopped || timer) return;
      if (Date.now() - last > max * 2) delay = base;
      log(`409 Conflict: another instance is polling. Retrying in ${delay / 1000}s.`);
      const wait = delay;
      delay = Math.min(delay * 2, max);
      last = Date.now();
      timer = setTimeout(async () => {
        // Stop here, not inside the error event, so the library can finish its cycle.
        await bot.stopPolling().catch(() => {});
        timer = setTimeout(restart, wait);
      }, 0);
    },
    stop() {
      stopped = true;
      clearTimeout(timer);
    },
  };
}

module.exports = { createConflictHandler };
