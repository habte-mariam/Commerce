const db = require('../db');
const { catalogKeyboard, productDetailKeyboard } = require('../utils/keyboards');

function findProduct(id) {
  return db.findProductById(id);
}

function registerCatalogHandlers(bot) {
  const sendCatalog = async (chatId) => {
    const products = db.getProducts();
    if (!products.length) {
      await bot.sendMessage(chatId, 'No products available right now.');
      return;
    }
    await bot.sendMessage(
      chatId,
      'Select a product to inspect details:',
      catalogKeyboard(products)
    );
  };

  bot.onText(/^🛍 Browse Products$/, async (msg) => {
    await sendCatalog(msg.chat.id);
  });

  bot.on('callback_query', async (query) => {
    const data = query.data || '';
    const chatId = query.message?.chat?.id;
    if (!chatId) return;

    if (data === 'catalog:list') {
      await bot.answerCallbackQuery(query.id);
      await sendCatalog(chatId);
      return;
    }

    if (data.startsWith('product:')) {
      const productId = data.replace('product:', '');
      const item = findProduct(productId);
      await bot.answerCallbackQuery(query.id);

      if (!item) {
        await bot.sendMessage(chatId, 'That product is no longer available.');
        return;
      }

      await bot.sendMessage(
        chatId,
        `*${item.name}*\nPrice: ${item.price} ETB\n${item.description}`,
        {
          parse_mode: 'Markdown',
          ...productDetailKeyboard(item.id),
        }
      );
    }
  });
}

module.exports = {
  findProduct,
  registerCatalogHandlers,
};
