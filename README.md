# Virtual EA

An AI personal executive assistant that turns your explicitly defined goals into a realistic daily schedule, adapts it when life changes, and learns from end-of-day reflection.

Today it is a private Telegram bot that keeps your goals and settings, plans your week on Sunday night and your day across all 24 hours (`/week`, `/today`), stores every plan as an immutable revision with an audit trail, publishes the week to a Google calendar of its own, and sends a nightly ping. It runs on Railway with a Postgres database.

## Set up the bot and deploy (one time)

You'll enter each secret only in Telegram, Railway's dashboard and, for the Railway token, the GitHub and Cursor secret settings. Never paste them into chat, issues or the repository.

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

### 4. Create the Railway project

The project is described in [`.railway/railway.ts`](.railway/railway.ts): the `web` service, the `nightly-ping` cron job and a Postgres database. The Railway CLI creates them from that file. A Hobby plan is enough.

1. Install the Railway CLI, version 5.42.1 or newer (`brew install railway` or `npm i -g @railway/cli`; `railway upgrade` updates it), then run `railway login`.
2. Let Railway read the repository: open [the Railway GitHub app](https://github.com/apps/railway-app/installations/new), choose your account, then **Only select repositories** > `pnav1023/Virtual-EA`. Skip this if Railway already has access.
3. In a clone of the repository, on `main`, run:

   ```bash
   npm install
   railway init --name virtual-ea
   ```

   This creates an empty project and links the folder to it. Don't create the project with **Deploy from GitHub repo** in the dashboard: that adds a service the config doesn't know about, and the next step would delete it.

### 5. Add the secrets as shared variables

1. Run `railway open` to open the project in the dashboard.
2. Go to **Project Settings > Shared Variables**, choose the `production` environment, and add `TELEGRAM_BOT_TOKEN`, `TELEGRAM_ALLOWED_USER_ID` and `TELEGRAM_WEBHOOK_SECRET` with the values from steps 1 to 3.
3. If a banner shows staged changes, choose **Deploy**.

Both services read these through references, so you enter each value once. To change one later, edit it here and deploy the staged change; Railway redeploys the services that use it.

### 6. Create the services, database and cron job

```bash
railway config plan
```

It lists what it will create: service `web`, service `nightly-ping` and database `postgres`, and nothing to change or destroy. Then run:

```bash
railway config apply
```

and confirm. Railway creates the Postgres database and passes its `DATABASE_URL` to both services, then builds both from `main`:

- `web` runs `npm run migrate` before each deploy and only goes live once `/health` answers.
- `nightly-ping` runs `npm run nightly-ping` on the cron schedule `*/15 * * * *` (every 15 minutes; Railway cron schedules are in UTC). You'll see the schedule under the service's **Settings > Cron Schedule**.

Later pushes to `main` deploy both services once CI passes. That needs the Railway GitHub app to have access to this repository (GitHub **Settings > Applications > Railway > Configure**); without it, `railway config apply` still succeeds but no push ever deploys. If you grant access afterwards, run `railway config apply` again. The file wins over dashboard edits to the settings it declares. After step 9, CI applies it on every push to `main`, so you only run `railway config apply` yourself this first time.

### 7. Give the web service a public domain

Generate a Railway domain, then redeploy so the running service sees it as `RAILWAY_PUBLIC_DOMAIN`:

```bash
railway domain --service web
railway redeploy --service web --yes
```

The first command prints the domain, for example `web-production-1234.up.railway.app`.

Each time the `web` service starts, it registers its webhook (`https://<domain>/telegram/webhook`, with the webhook secret) and the bot's command menu with Telegram. Repeating that changes nothing, so every deploy does it. Changing the bot token, the webhook secret or the domain redeploys the service, which registers again. `railway logs --service web` shows `registered the Telegram webhook and command menu`.

If Telegram was unreachable, the log says `Telegram bot registration failed` and the service keeps serving. Redeploy, or register by hand from a shell inside the service (the first time, the CLI asks to register an SSH key):

```bash
railway ssh --service web
npm run telegram:set-webhook
```

It prints the registered URL and `"lastError": null`.

### 8. Check it works

- Send the bot `hello`. It replies `Echo: hello`.
- Open `https://<your-domain>/health`. It shows `{"status":"ok"}`.
- After 21:00 New York time the bot sends `Nightly ping: the assistant is running.` once. `railway cron list --service nightly-ping` shows recent runs. To change the time or timezone, edit `NIGHTLY_PING_TIME` (HH:MM, 24-hour) and `USER_TIMEZONE` (an IANA name such as `America/New_York`) in `.railway/railway.ts` and push to `main`; CI applies it (step 9).

Messages from anyone else get no reply and aren't stored.

### 9. Let CI and cloud agents run Railway without your computer

One Railway project token lets GitHub Actions apply `.railway/railway.ts` on every push to `main`, and lets Cursor cloud agents run the Railway CLI (`railway logs`, `railway status`, `railway config plan`). A project token only reaches one environment of this project.

1. Run `railway open`, then go to **Project Settings > Tokens**. Create a token named `ci-and-agents` for the `production` environment and copy it.
2. In GitHub, open the repository's **Settings > Secrets and variables > Actions**, choose **New repository secret**, and add `RAILWAY_TOKEN` with the token.
3. In the [Cursor dashboard](https://cursor.com/dashboard/cloud-agents), open the cloud agent **Secrets**, and add `RAILWAY_TOKEN` with the same token, scoped to this repository. Cloud agents can then run, for example, `npx -y @railway/cli logs --service web`. The CLI reads the token from the environment, so they don't need `railway login` or `railway link`.

The `railway-config` job in [`.github/workflows/ci.yml`](.github/workflows/ci.yml) runs after `check` on pushes to `main`, and is skipped while `RAILWAY_TOKEN` isn't set. Railway waits for every check on the commit before deploying, so the config is applied first. It runs `railway config apply --yes`, which refuses destructive changes (deleting a service or variable); such a run fails and holds the deploy until someone applies it by hand with `railway config apply --yes --confirm-destructive`, which a cloud agent can also do. To rotate the token, create a new one, update both secrets, then delete the old one.

## Configuration

| Variable                   | Used by   | Notes                                                         |
| -------------------------- | --------- | ------------------------------------------------------------- |
| `DATABASE_URL`             | web, cron | Set by Railway from the Postgres database                     |
| `TELEGRAM_BOT_TOKEN`       | web, cron | Secret, from BotFather                                        |
| `TELEGRAM_ALLOWED_USER_ID` | web, cron | Secret, your numeric Telegram user ID                         |
| `TELEGRAM_WEBHOOK_SECRET`  | web       | Secret, sent by Telegram in `X-Telegram-Bot-Api-Secret-Token` |
| `USER_TIMEZONE`            | web, cron | Default `America/New_York`                                    |
| `NIGHTLY_PING_TIME`        | web, cron | Default `21:00`                                               |
| `GOOGLE_CLIENT_ID`         | web, cron | From the Google Cloud OAuth client; see "Google Calendar"     |
| `GOOGLE_CLIENT_SECRET`     | web, cron | Secret, from the same OAuth client                            |
| `GOOGLE_REDIRECT_URI`      | web, cron | `https://<domain>/google/callback`                            |
| `TOKEN_ENCRYPTION_KEY`     | web, cron | Secret, 32 random bytes in base64 (`openssl rand -base64 32`) |

## Goals and settings

The bot keeps your settings (timezone, review time, sleep and meal minimums and optional windows), goals and activity templates, and shows them when you send `/goals` and `/settings`. They come from one YAML seed. [`seed/example.yaml`](seed/example.yaml) documents every field; its targets are placeholders. Once a seed is applied, its `timezone` and `review_time` replace `USER_TIMEZONE` and `NIGHTLY_PING_TIME` for the nightly ping.

This repository is public, so **don't commit your own seed**. `seed/*.yaml` other than the example is git-ignored. Keep yours in a shared variable instead:

1. Copy `seed/example.yaml` to `seed/mine.yaml` and edit it.
2. Check it locally: `npm run build && npm run seed:check -- seed/mine.yaml`. Every problem is listed with where it is, for example `goals.zone-two.target: must be more than 0`.
3. In the dashboard (`railway open`), go to **Project Settings > Shared Variables**, choose `production`, and add `SEED_YAML` with the file's contents pasted as-is. If newlines get mangled, add `SEED_YAML_BASE64` instead, with the output of `base64 < seed/mine.yaml | tr -d '\n'`, and change the reference in `.railway/railway.ts` to match. Deploy the staged change.
4. The `web` service applies the seed before each deploy (`npm run pre-deploy` runs the migrations, then `npm run seed:apply-if-set`). The deploy log shows what changed, such as `goals updated: zone-two`, or `Nothing changed.`; with no seed set it says it skipped it. A seed that fails validation fails the deploy, the log lists every problem, and the previous deployment keeps serving.
5. Send the bot `/goals` and `/settings` to see what it understood, and `/today` for today's plan.

To change something later, update the variable and deploy the staged change; the redeploy applies it. To apply by hand, run `npm run seed:apply` from `railway ssh --service web`. Avoid `railway run` for that: it runs on your machine, where the database's private address isn't reachable. The seed describes everything: a changed goal, template or setting gets a new version (earlier periods keep the old one), and a goal or template you remove from the seed is archived, not deleted. Keys (`key: zone-two`) identify things across versions, so renaming a key archives the old one and creates a new one.

`seed:check` and `seed:apply` take a file path, `-` for standard input, or no argument to read `SEED_YAML` or `SEED_YAML_BASE64`.

## Today's plan

`/today` shows the day hour by hour: last night's Sleep, meals, activities for daily goals that have activity templates, and tonight's Sleep, then the one thing to do next. The first `/today` of a day plans it from that moment and stores the plan as revision 1 (actor: assistant); later `/today` messages show the stored plan. Quantity goals such as steps or nutrition are tracked, not scheduled. Once the week is planned, `/today` shows its day from the week plan. The placement rules (when Sleep and meals go without fixed times, how activities are chosen and what happens when something doesn't fit) are in [ADR 0005](docs/adr/0005-greedy-day-scheduler.md).

The bot's command menu is refreshed on every deploy (step 7).

## The week's plan

On Sunday at your review time the bot plans Monday to Sunday and sends it: each day's blocks, anything that couldn't be planned, and the next thing to do. It stores the plan as revision 1 of the week (trigger `weekly_job`). `/week` shows it again; if the week has no plan yet, `/week` plans the rest of it from now, keeping any day already planned with `/today`. Weekly goals are spread over the days their spreading rules allow, with the rest days and daily cap kept; with no spreading hint, sessions are spread over the whole week. A miss mid-week is respread over the days left, never doubled up, and what doesn't fit is reported as not planned. The rules are in [ADR 0006](docs/adr/0006-weekly-spreading.md).

The weekly plan runs from the same `nightly-ping` cron service, every 15 minutes, so it needs no change in Railway.

## Google Calendar

The assistant publishes the week to a calendar it creates in your Google account, named "Virtual EA". Your other calendars are untouched. Each event holds only the block's label and the activity template's instructions. Every 15 minutes the `nightly-ping` cron service makes that calendar match the latest week plans (this week and next): new blocks are added, moved ones updated and removed ones deleted. Anything that has already started is left alone. Publishing twice changes nothing. If Google is down, the plan stays in the database, each event is retried with backoff, and the bot tells you once that the sync is incomplete. `/calendar` shows how the sync is going. The design is in [ADR 0008](docs/adr/0008-publishing-through-a-staged-outbox.md).

Google tokens are stored encrypted with `TOKEN_ENCRYPTION_KEY`. Replacing that key makes the stored tokens unreadable, so you'd need to reconnect.

To turn it on (one time):

1. In the [Google Cloud console](https://console.cloud.google.com/projectcreate), create a project named `Virtual EA`.
2. Open [Google Calendar API](https://console.cloud.google.com/apis/library/calendar-json.googleapis.com) for that project and choose **Enable**.
3. Open [Google Auth Platform](https://console.cloud.google.com/auth/overview) and choose **Get started**. Enter the app name `Virtual EA` and your email, choose **External** as the audience, and finish.
4. Under **Data Access**, choose **Add or remove scopes**, paste these two into **Manually add scopes**, then **Add to table**, **Update** and **Save**:

   ```text
   https://www.googleapis.com/auth/calendar.app.created
   https://www.googleapis.com/auth/calendar.freebusy
   ```

   The first lets the app create its own calendar and manage the events on it, and nothing else. The second lets it see when your other calendars are busy (used from slice 6), so you only consent once.

5. Under **Audience**, choose **Publish app**, then **Confirm**. In "Testing" status Google expires the sign-in after 7 days. The app stays unverified, which is fine for your own account: the consent screen warns that Google hasn't verified it.
6. Under **Clients**, choose **Create client**: type **Web application**, name `Virtual EA`, and under **Authorized redirect URIs** add `https://<domain>/google/callback`, with the web service's domain from "Give the web service a public domain" above. Choose **Create** and copy the client ID and client secret.
7. In Railway (`railway open`), under **Project Settings > Shared Variables**, `production`, add `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`. `GOOGLE_REDIRECT_URI` must match step 6 exactly, and `TOKEN_ENCRYPTION_KEY` must be 32 random bytes in base64 (`openssl rand -base64 32`); add them too if they aren't there. Deploy the staged change.
8. Send the bot `/calendar` and open the link within 15 minutes. If you're trying it with a test Google account first, sign in with that one: the warning appears, choose **Advanced**, then **Go to Virtual EA**, and allow both permissions. The browser says it's connected, the bot confirms, and the "Virtual EA" calendar fills with the planned weeks within a minute.

To move to another Google account later, send `/calendar` again and sign in with that account. The assistant creates its calendar there and fills it. The calendar in the old account stays as it was; delete it in Google Calendar if you don't want it.

## Development

Needs Node 22 and Postgres.

```bash
npm install
createdb virtual_ea_test   # tests use postgres://postgres:postgres@localhost:5432/virtual_ea_test by default
npm run check              # lint, typecheck, module boundaries, tests
```

Set `DATABASE_URL` to point tests at another database. Code layout and import rules are in [src/packages/README.md](src/packages/README.md).

| Command                | What it does                                             |
| ---------------------- | -------------------------------------------------------- |
| `npm run dev`          | Runs the web service with reload (reads env)             |
| `npm run build`        | Compiles to `dist/`                                      |
| `npm run migrate`      | Applies database migrations                              |
| `npm run pre-deploy`   | Migrates, then applies the seed if it is set             |
| `npm run nightly-ping` | Runs the scheduled jobs once (nightly ping, weekly plan) |
| `npm run seed:check`   | Validates a seed (no database needed)                    |
| `npm run seed:apply`   | Validates and applies a seed                             |

Domain terms are defined in [GLOSSARY.md](GLOSSARY.md), and decisions are recorded in [docs/adr/](docs/adr/).
