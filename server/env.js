require("dotenv").config();
const { cleanEnv, num, str, bool } = require("envalid");
const { readFileSync } = require("node:fs");

const supportedDBClients = [
  "pg",
  "pg-native",
  "sqlite3",
  "better-sqlite3",
  "mysql",
  "mysql2"
];

// make sure custom alphabet is not empty
if (process.env.LINK_CUSTOM_ALPHABET === "") {
  delete process.env.LINK_CUSTOM_ALPHABET;
}

// if is started with the --production argument, then set NODE_ENV to production
if (process.argv.includes("--production")) {
  process.env.NODE_ENV = "production";
}

const spec = {
  PORT: num({ default: 3000 }),
  SITE_NAME: str({ example: "432", default: "432" }),
  DEFAULT_DOMAIN: str({ example: "432.sk", default: "localhost:3000" }),
  DOMAINS_PAYTO: str({ default: "" }),
  DOMAINS_IPFS: str({ default: "" }),
  DOMAINS_MAGNET: str({ default: "" }),
  ADDITIONAL_DOMAINS: str({ default: "" }),
  LINK_LENGTH: num({ default: 6 }),
  LINK_CUSTOM_ALPHABET: str({ default: "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789-_" }),
  ANONYMOUS_LINK_EXPIRATION_DAYS: num({ default: 30 }),
  FREE_LINK_EXPIRATION_DAYS: num({ default: 120 }),
  TRUST_PROXY: bool({ default: true }),
  DB_CLIENT: str({ choices: supportedDBClients, default: "better-sqlite3" }),
  DATABASE_URL: str({ default: "" }),
  DB_FILENAME: str({ default: "db/data" }),
  DB_HOST: str({ default: "localhost" }),
  DB_PORT: num({ default: 5432 }),
  DB_NAME: str({ default: "432" }),
  DB_USER: str({ default: "postgres" }),
  DB_PASSWORD: str({ default: "" }),
  DB_SSL: bool({ default: false }),
  DB_POOL_MIN: num({ default: 0 }),
  DB_POOL_MAX: num({ default: 10 }),
  REDIS_ENABLED: bool({ default: false }),
  REDIS_HOST: str({ default: "127.0.0.1" }),
  REDIS_PORT: num({ default: 6379 }),
  REDIS_PASSWORD: str({ default: "" }),
  REDIS_DB: num({ default: 0 }),
  DISALLOW_ANONYMOUS_LINKS: bool({ default: false }),
  SERVER_IP_ADDRESS: str({ default: "" }),
  SERVER_CNAME_ADDRESS: str({ default: "" }),
  CUSTOM_DOMAIN_USE_HTTPS: bool({ default: false }),
  MAIL_ENABLED: bool({ default: false }),
  MAIL_HOST: str({ default: "" }),
  MAIL_PORT: num({ default: 587 }),
  MAIL_SECURE: bool({ default: false }),
  MAIL_USER: str({ default: "" }),
  MAIL_FROM: str({ default: "", example: "432 <support@432.sk>" }),
  MAIL_PASSWORD: str({ default: "" }),
  REFUND_EMAIL_SERVICE: str({ default: "" }),
  REFUND_EMAIL_FROM: str({ default: "refunds@432.sk" }),
  REFUND_EMAIL_FROM_NAME: str({ default: "432 Refunds" }),
  ENABLE_RATE_LIMIT: bool({ default: false }),
  REPORT_EMAIL: str({ default: "" }),
  CONTACT_EMAIL: str({ default: "" }),
  GIT_URL: str({ default: "" }),
  NODE_APP_INSTANCE: num({ default: 0 }),
  PRO_MEMBERSHIP: bool({ default: false }),
	PRO_PRICE: num({ default: 10 }),
  PRO_CURRENCY: str({ default: "USD" }),
  COREPORT_URL: str({ default: "https://coreport.net" }),
  COREPORT_CORE_ID: str({ default: "" }),
	COREPORT_LINK_KEY: str({ default: "" }),
  COREPORT_SETTLEMENT_CURRENCY: str({ default: "USDX" }),
  COREPORT_WEBHOOK_URL: str({ default: "" }),
  COREPORT_WEBHOOK_JWKS_URL: str({ default: "" }),
  COREPORT_WEBHOOK_VERIFY_KEY_JWK: str({ default: "" }),
  PAYMENT_COLLECTOR_COREID: str({ default: "" }),
  PAYMENT_PORTAL_FEE_PERCENT: num({ default: 2 }),
  PAID_LINK_MAX_AMOUNT: num({ default: 10 }),
  BETTER_AUTH_URL: str({ default: "" }),
  BETTER_AUTH_SECRET: str({ default: "" }),
  ADMIN_EMAILS: str({ default: "" }),
  CLOUDFLARE_CLIENT_ID: str({ default: "" }),
  CLOUDFLARE_CLIENT_SECRET: str({ default: "" }),
  CLOUDFLARE_REDIRECT_URI: str({ default: "" }),
  CLOUDFLARE_EMAIL_ENABLED: bool({ default: false }),
  CLOUDFLARE_EMAIL_ACCOUNT_ID: str({ default: "" }),
  CLOUDFLARE_EMAIL_API_TOKEN: str({ default: "" }),
  CLOUDFLARE_EMAIL_FROM: str({ default: "notifications@432.sk" }),
  CLOUDFLARE_EMAIL_FROM_NAME: str({ default: "432" }),
	PRO_GRACE_PERIOD_DAYS: num({ default: 7 }),
  PRO_EXPIRATION_NOTICE_DAYS: num({ default: 7 }),
  APP_ORIGIN: str({ default: "" }),
};

for (const key in spec) {
  const file_key = key + "_FILE";
  if (!(file_key in process.env)) continue;
  try {
    process.env[key] = readFileSync(process.env[file_key], "utf8").trim();
  } catch {
    // on error, env_FILE just doesn't get applied.
  }
}

const env = cleanEnv(process.env, spec);

module.exports = { ...env };
