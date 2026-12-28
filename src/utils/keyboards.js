function mainMenuKeyboard() {
  return {
    reply_markup: {
      keyboard: [
        [{ text: '🛍 Browse Products' }, { text: '📦 My Orders' }],
        [{ text: 'ℹ️ About Store' }],
      ],
      resize_keyboard: true,
    },
  };
}

function catalogKeyboard(products) {
  const inline_keyboard = products.map((item) => [
    {
      text: `${item.name} — ${item.price} ETB`,
      callback_data: `product:${item.id}`,
    },
  ]);

  return { reply_markup: { inline_keyboard } };
}

function productDetailKeyboard(productId) {
  return {
    reply_markup: {
      inline_keyboard: [
        [{ text: '🛒 Order Now', callback_data: `order:${productId}` }],
        [{ text: '⬅️ Back to Catalog', callback_data: 'catalog:list' }],
      ],
    },
  };
}

module.exports = {
  mainMenuKeyboard,
  catalogKeyboard,
  productDetailKeyboard,
};
