# Commerce Telegram Bot

A shop inside Telegram: catalog, cart, checkout, payment receipts, order tracking and an inline admin panel. Node.js (CommonJS), polling mode, no native modules.

## Features

- Categories, search, pagination, stock counts, product photos, out-of-stock markers
- Multi-item cart and checkout (name, phone, address, note, payment method)
- Cash on Delivery, Telebirr and bank transfer with receipt upload
- Order IDs such as `ORD-261229-0001`, stock control, My Orders
- Admin panel: products, orders, receipt approval, sales summary, customer notifications
- JSON file storage, or PostgreSQL when `DATABASE_URL` is set

## Layout

```
index.js                 startup, polling errors, shutdown
src/config.js            environment settings, isAdmin
src/bot.js               routes messages and button taps
src/health.js            HTTP health check for Render
src/db.js                picks the storage driver
src/db/rules.js          order, stock and payment rules
src/db/jsonStore.js      JSON file driver
src/db/postgresStore.js  PostgreSQL driver
src/db/legacy.js         converts the old data file
src/handlers/            start, catalog, cart, order, myOrders, admin, adminProducts
src/utils/               format, keyboards, log, ui, validate
scripts/                 JSON to PostgreSQL import
test/                    flow tests with a fake Telegram client
```

## Run locally (Termux)

```bash
pkg install -y git nodejs
npm install
npm test
cp -n .env.example .env
nano .env
npm start
```

Use a **separate test bot** from @BotFather locally. Two copies polling one token cause `409 Conflict`. Photo IDs belong to one bot, so do not share a database between the test bot and the live bot.

## Settings

| Variable | Meaning |
|---|---|
| `BOT_TOKEN` | Token from @BotFather (required) |
| `ADMIN_IDS` | Comma-separated Telegram user IDs. Send `/myid` to find yours |
| `TELEBIRR_DETAILS`, `BANK_DETAILS` | Payment instructions; empty hides the method |
| `DATABASE_URL` | PostgreSQL connection string; empty uses the JSON file |
| `DB_FILE` | JSON file path (default `data/commerce.json`) |
| `SHOP_NAME`, `CURRENCY`, `TIME_ZONE` | Display settings |
| `PORT` | Set by Render |

Each admin must press **Start** in the bot once, or Telegram will not deliver notifications to them.

## Commands

Customers: `/start`, `/catalog`, `/search word`, `/cart`, `/myorders`, `/cancel`, `/help`, `/myid`

Admins: `/admin`, `/orders [pending|confirmed|delivered|cancelled|review]`, `/setstatus ORDER_ID confirmed|delivered|cancelled`, `/addproduct [name | price | stock | category | description]`, `/delproduct ID`

## How orders work

- Stock is reserved when the customer confirms, and returned if the order is cancelled.
- Status moves `pending → confirmed → delivered`; pending and confirmed orders can be cancelled.
- Approving a receipt confirms the order. **Check in Telebirr or your bank that the money arrived first**: screenshots can be faked.
- Unpaid orders do not expire. Cancel them to free the stock.
- Revenue counts money received: approved receipts and delivered orders.

## Deploy on Render

1. Create a Web Service from this repository (a Background Worker also works).
2. Build command: `npm install`. Start command: `npm start`.
3. Add `BOT_TOKEN`, `ADMIN_IDS`, `DATABASE_URL`, your payment details and `NODE_VERSION=24`.
4. Run only one instance.

Free web service limits:

- It sleeps after 15 minutes without web traffic, and the bot stops answering. Use a paid instance, or an uptime monitor that opens your service URL every 10 minutes.
- Its files are erased on every redeploy, restart or sleep. The JSON file will not survive, so set `DATABASE_URL`.
- Render's free PostgreSQL expires after 30 days. Neon or Supabase are alternatives.

## PostgreSQL

Put the connection string in `DATABASE_URL`; tables are created at startup. With Supabase, use the Session pooler string.

To copy existing JSON data into an empty database:

```bash
npm run migrate:pg
```

## Old data

On first start, an older `commerce.json` is converted and the original is saved as `commerce.json.backup-<time>`. Check products and orders afterwards. Products without a stock count start at 0.

## Storage and test data

Set `DATABASE_URL` in Render to a PostgreSQL database. Without it, `data/commerce.json` is erased on each restart or deploy of a free instance. Check that the database plan itself does not expire.

Remove test records (dry run first, then add `--yes`):
`node scripts/cleanup-test-data.js --order ORD-261229-0001 --product 3`

## Telegram Mini App

The same Node service serves the store at `/app` and its API under `/api/`.

1. Set `WEBAPP_URL=https://YOUR-SERVICE.onrender.com/app` in Render.
2. In @BotFather: `/mybots` → Bot Settings → Menu Button → send the same URL.
3. Send `/start` and tap **Open Store**.

API requests carry Telegram `initData`, verified with `BOT_TOKEN` and valid for one hour. Reopen the app if it expires. Admin routes require an ID in `ADMIN_IDS`.

Local browser test (use a separate test bot token): `WEBAPP_DEV_MOCK=true PORT=3000 npm start`, then open `http://localhost:3000/app?dev=YOUR_ID`.
