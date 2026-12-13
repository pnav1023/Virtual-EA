# Virtual EA

An AI personal executive assistant that turns your explicitly defined goals into a realistic daily schedule, adapts it when life changes, and learns from end-of-day reflection.

Today it is a walking skeleton: a private Telegram bot that echoes your messages, stores them with an audit trail, and sends a nightly ping. It runs on Render with a Postgres database.

## Set up the bot and deploy (one time)

You'll enter each secret only in Telegram and in Render's dashboard. Never paste them into chat, issues or the repository.

### 1. Create the bot with BotFather

1. In Telegram, open a chat with **@BotFather** (it has a blue verified check).
2. Send `/newbot`.
3. Enter a display name, for example `Virtual EA`.
4. Enter a username that ends in `bot`, for example `pranav_virtual_ea_bot`.
5. BotFather replies with a token like `123456789:AA...`. This is `TELEGRAM_BOT_TOKEN`. Keep it in your password manager.
6. Send `/setjoingroups`, choose your bot, then choose **Disable**, so nobody can add it to a group.

### 2. Find your numeric Telegram user ID

1. Open a chat with your new bot and send it `/start`. The bot can only message you after you've done this, and the nightly ping depends on it.
2. In a browser, open `https://api.telegram.org/bot<TOKEN>/getUpdates`, with your token in place of `<TOKEN>`.
3. Find `"from":{"id":123456789,...`. That number is `TELEGRAM_ALLOWED_USER_ID`.

Do this before step 5: `getUpdates` stops working once a webhook is registered.

### 3. Generate a webhook secret

Run `openssl rand -hex 32` in a terminal. The output is `TELEGRAM_WEBHOOK_SECRET`. Telegram allows only letters, digits, `_` and `-`, which hex output satisfies.

### 4. Deploy the Blueprint on Render

1. In the [Render Dashboard](https://dashboard.render.com), choose **New > Blueprint**.
2. Connect GitHub if asked, and pick `pnav1023/Virtual-EA`. Render reads `render.yaml` and lists three resources: `virtual-ea-web` (web service), `virtual-ea-nightly-ping` (cron job) and `virtual-ea-db` (Postgres).
3. Render asks for each secret. Enter:
   - for `virtual-ea-web`: `TELEGRAM_BOT_TOKEN`, `TELEGRAM_ALLOWED_USER_ID` and `TELEGRAM_WEBHOOK_SECRET`;
   - for `virtual-ea-nightly-ping`: `TELEGRAM_BOT_TOKEN` and `TELEGRAM_ALLOWED_USER_ID` (the same values again).
4. Choose **Deploy Blueprint**. The first deploy creates the database, runs the migrations and starts the web service. All three resources are on paid plans, which you'll see before confirming.

To change a secret later, open the service in the dashboard, go to **Environment**, edit the value and save. Render redeploys the service.

### 5. Register the webhook

1. In the dashboard, open `virtual-ea-web` and wait until the deploy is **Live**.
2. Open the **Shell** tab and run:

   ```bash
   npm run telegram:set-webhook
   ```

   It uses the token and secret already set on the service and the service's public URL (`RENDER_EXTERNAL_URL`), so you don't type any secret. It prints the registered URL, which should end in `/telegram/webhook`, and `"lastError": null`.

Run it again if you change the bot token or the webhook secret.

### 6. Check it works

- Send the bot `hello`. It replies `Echo: hello`.
- Open `https://<your-service>.onrender.com/health`. It shows `{"status":"ok"}`.
- After 21:00 New York time the bot sends `Nightly ping: the assistant is running.` once. To change the time or timezone, edit `NIGHTLY_PING_TIME` (HH:MM, 24-hour) and `USER_TIMEZONE` (an IANA name such as `America/New_York`) on **both** services.

Messages from anyone else get no reply and aren't stored.

## Configuration

| Variable                   | Used by   | Notes                                                         |
| -------------------------- | --------- | ------------------------------------------------------------- |
| `DATABASE_URL`             | web, cron | Set by Render from the database                               |
| `TELEGRAM_BOT_TOKEN`       | web, cron | Secret, from BotFather                                        |
| `TELEGRAM_ALLOWED_USER_ID` | web, cron | Secret, your numeric Telegram user ID                         |
| `TELEGRAM_WEBHOOK_SECRET`  | web       | Secret, sent by Telegram in `X-Telegram-Bot-Api-Secret-Token` |
| `USER_TIMEZONE`            | web, cron | Default `America/New_York`                                    |
| `NIGHTLY_PING_TIME`        | web, cron | Default `21:00`                                               |

## Development

Needs Node 22 and Postgres.

```bash
npm install
createdb virtual_ea_test   # tests use postgres://postgres:postgres@localhost:5432/virtual_ea_test by default
npm run check              # lint, typecheck, module boundaries, tests
```

Set `DATABASE_URL` to point tests at another database. Code layout and import rules are in [src/packages/README.md](src/packages/README.md).

| Command                | What it does                                 |
| ---------------------- | -------------------------------------------- |
| `npm run dev`          | Runs the web service with reload (reads env) |
| `npm run build`        | Compiles to `dist/`                          |
| `npm run migrate`      | Applies database migrations                  |
| `npm run nightly-ping` | Runs the nightly ping job once               |
