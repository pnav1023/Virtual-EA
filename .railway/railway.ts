// Railway Infrastructure as Code: https://docs.railway.com/infrastructure-as-code
// Preview with `railway config plan`, apply with `railway config apply`.
//
// This file describes the whole project: a resource missing from it is deleted
// on the next apply. Railway does not read it during deploys; the
// `railway-config` CI job applies it on every push to main, after `check`.
//
// The Telegram secrets, the seed, the Google OAuth client and the token
// encryption key are project shared variables, set in the dashboard (Project
// Settings > Shared Variables). They never live in this repository.
import { defineRailway, github, postgres, project, service } from "railway/iac";

export default defineRailway((ctx) => {
  const db = postgres("postgres");

  // Railpack builds both services: it reads the Node version from
  // .node-version and installs devDependencies, which the build needs.
  const source = github("pnav1023/Virtual-EA", {
    branch: "main",
    // Deploy a push only after its GitHub checks pass.
    checkSuites: true,
  });

  const settings = {
    DATABASE_URL: db.env.DATABASE_URL,
    TELEGRAM_BOT_TOKEN: ctx.shared.TELEGRAM_BOT_TOKEN,
    TELEGRAM_ALLOWED_USER_ID: ctx.shared.TELEGRAM_ALLOWED_USER_ID,
    USER_TIMEZONE: "America/New_York",
    NIGHTLY_PING_TIME: "21:00",
    // Google Calendar stays off until all four are set.
    GOOGLE_CLIENT_ID: ctx.shared.GOOGLE_CLIENT_ID,
    GOOGLE_CLIENT_SECRET: ctx.shared.GOOGLE_CLIENT_SECRET,
    GOOGLE_REDIRECT_URI: ctx.shared.GOOGLE_REDIRECT_URI,
    // 32 random bytes, base64. Seals OAuth tokens in the database; replacing
    // it makes stored tokens unreadable, so every service must reconnect.
    TOKEN_ENCRYPTION_KEY: ctx.shared.TOKEN_ENCRYPTION_KEY,
  };

  const web = service("web", {
    source,
    build: "npm run build",
    // Migrates, then applies SEED_YAML if it is set. A seed that fails
    // validation fails the deploy, and the previous deployment keeps serving.
    preDeploy: "npm run pre-deploy",
    // On start the service registers its webhook and command menu with Telegram.
    start: "npm start",
    healthcheck: "/health",
    env: {
      ...settings,
      TELEGRAM_WEBHOOK_SECRET: ctx.shared.TELEGRAM_WEBHOOK_SECRET,
      // Applied before each deploy; see "Goals and settings" in the README.
      SEED_YAML: ctx.shared.SEED_YAML,
    },
  });

  const nightlyPing = service("nightly-ping", {
    source,
    build: "npm run build",
    start: "npm run nightly-ping",
    deploy: {
      // Every 15 minutes, in UTC. The job checks the local time in
      // USER_TIMEZONE and sends at most one ping per local day.
      cronSchedule: "*/15 * * * *",
      // The next scheduled run is the retry.
      restartPolicyType: "NEVER",
    },
    env: settings,
  });

  return project("virtual-ea", {
    resources: [web, nightlyPing, db],
  });
});
