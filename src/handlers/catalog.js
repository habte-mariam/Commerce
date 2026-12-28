const { catalogKeyboard, productDetailKeyboard } = require('../utils/keyboards');

const SAMPLE_PRODUCTS = [
  {
    id: 'shoe-01',
    name: 'Classic Runner',
    price: 3200,
    description: 'Lightweight everyday sneaker for daily wear.',
  },
  {
    id: 'shoe-02',
    name: 'Court Leather',
    price: 3850,
    description: 'Clean low-top leather finish with cushioned sole.',
  },
  {
    id: 'shoe-03',
    name: 'Trail Grip',
    price: 4100,
    description: 'Reinforced outsole built for rough roads.',
  },
];

function findProduct(id) {
  return SAMPLE_PRODUCTS.find((item) => item.id === id);
}

function registerCatalogHandlers(bot) {
  const sendCatalog = async (chatId) => {
    await bot.sendMessage(
      chatId,
      'Select a product to inspect details:',
      catalogKeyboard(SAMPLE_PRODUCTS)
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
  SAMPLE_PRODUCTS,
  findProduct,
  registerCatalogHandlers,
};
