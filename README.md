# 432

**432** is a modern URL shortener for web links, PayTo, IPFS, Magnet links, and more. It supports custom domains, QR codes, password protection, statistics, Pro subscriptions, and a REST API.

The public 432 portal runs at [432.sk](https://432.sk).

## Table of Contents

- [432](#432)
  - [Table of Contents](#table-of-contents)
  - [Key Features](#key-features)
  - [Setup](#setup)
  - [Docker](#docker)
    - [Supabase Postgres](#supabase-postgres)
    - [Automatic Server Deployment](#automatic-server-deployment)
    - [Docker Database Persistence and Backups](#docker-database-persistence-and-backups)
  - [API](#api)
  - [Configuration](#configuration)
  - [Cloudflare Customer DNS Setup](#cloudflare-customer-dns-setup)
  - [Themes and Customizations](#themes-and-customizations)
  - [Contributing](#contributing)
  - [License](#license)

## Key Features

- Self-hostable URL shortener with SQLite, Postgres, and MariaDB/MySQL support
- Postgres is recommended for production
- CorePass passkeys for sign-in, registration and recovery
- Custom domains for Pro users
- Optional Cloudflare OAuth flow for customers to add DNS records to their own Cloudflare account
- PayTo, IPFS, Magnet, and Tor link handling
- Optional PayTo and IPFS gateway redirects for Pro users
- Optional lazy WebTorrent audio/video player for Pro magnet links
- QR pages for every short link
- Password-protected links for Pro users
- Link statistics for Pro users, including normal vs QR visits
- API keys with one-time secret display
- Admin panel for users, domains, and links
- Monthly, yearly and custom Pro payments through CorePort in USDX

## Setup

The only prerequisite is [Node.js](https://nodejs.org/) 24 or newer. The Docker image tracks the latest Node.js release line. The default local database is SQLite. You can optionally use Postgres or MariaDB/MySQL for the database and Redis for cache/queues.

1. Clone [432sk/432](https://github.com/432sk/432) or download a [release](https://github.com/432sk/432/releases).
2. Install dependencies:

```sh
npm install
```

3. Initialize the database:

```sh
npm run migrate
```

4. Start the app:

```sh
npm run dev
```

For production:

```sh
npm start
```

## Docker

Start the default SQLite setup:

```sh
docker compose up
```

For development with live-mounted source files and automatic server restarts:

```sh
docker compose -f docker-compose.yml -f docker-compose.dev.yml up --build -d
```

Open `http://localhost:3000`. Database migrations run on startup.

Available Compose files:

- [`docker-compose.yml`](./docker-compose.yml): SQLite
- [`docker-compose.sqlite-redis.yml`](./docker-compose.sqlite-redis.yml): SQLite with Redis
- [`docker-compose.postgres.yml`](./docker-compose.postgres.yml): Postgres with Redis
- [`docker-compose.mariadb.yml`](./docker-compose.mariadb.yml): MariaDB with Redis
- [`docker-compose.supabase.yml`](./docker-compose.supabase.yml): Supabase Postgres with local Redis

Official Docker images are published to GitHub Container Registry:

```text
ghcr.io/432sk/432
```

Published database-default tags:

- `latest` and `latest-postgres`: production-preferred image, defaulting to `DB_CLIENT=pg`
- `latest-supabase`: Supabase-ready image, defaulting to `DB_CLIENT=pg`
- `latest-mariadb`: MariaDB/MySQL image, defaulting to `DB_CLIENT=mysql2`
- `latest-sqlite`: SQLite image, defaulting to `DB_CLIENT=better-sqlite3`

The same application code supports all database modes. You can override `DB_CLIENT` and connection variables at runtime.

### When to use Redis

For one application process, start with Postgres and `REDIS_ENABLED=false`. The app reads directly from SQL, processes visits in the Node process and keeps rate limits in memory. In-memory counters reset on restart, and an interrupted process can lose unfinished visit records.

Enable Redis for shared rate limits across workers or replicas, or to move visit processing into the Bull queue. Redis also caches links, domains, hosts and users for up to 15 minutes and statistics for one minute. Payments, membership and links are stored in SQL in both modes.

The production and Postgres Compose files explicitly enable Redis. To run without it, set `REDIS_ENABLED: false` in the server's Compose environment and remove the Redis service and its `depends_on` entry. Changing the env file alone leaves the Compose override in place.

### Supabase Postgres

Supabase can replace the locally managed Postgres container in production. Create a
Supabase project, open its **Connect** panel, and copy either:

- the Direct connection URI for a persistent server with IPv6 connectivity; or
- the Session pooler URI for a persistent server on an IPv4-only network.

Set the URI and required application secrets in `.env`:

```env
DATABASE_URL=postgresql://postgres.project-ref:password@region.pooler.supabase.com:5432/postgres
BETTER_AUTH_SECRET=replace-with-a-long-random-secret
DEFAULT_DOMAIN=links.example.com
BETTER_AUTH_URL=https://links.example.com
```

If the database password contains reserved URL characters, use the exact URI copied
from the Supabase dashboard or URL-encode the password. Do not commit `.env`.

Start the application and Redis without a local Postgres container:

```sh
docker compose -f docker-compose.supabase.yml up -d
```

The container applies Knex migrations to Supabase before starting the server. The
Compose file enables SSL for the database connection. For tighter security, enable
SSL enforcement and restrict database access to the production server's IP ranges in
the Supabase dashboard.

Use Supabase's managed backups as the primary recovery layer, and periodically export
an additional off-provider backup for defense in depth. See the official
[connection guide](https://supabase.com/docs/guides/database/connecting-to-postgres)
and [database overview](https://supabase.com/docs/guides/database/overview).

### Automatic Server Deployment

The Docker image workflow can also update a production server after the `latest` image is pushed from `main`.

On the server, keep a deployment directory with `.env` and a Compose file that uses the published image. You can use [`docker-compose.production.yml`](./docker-compose.production.yml) as the server Compose file:

```sh
mkdir -p /opt/432
cd /opt/432
# place .env here and copy docker-compose.production.yml here as docker-compose.yml
docker compose up -d
```

Set these GitHub repository secrets to enable deployment:

| Secret | Required | Description |
| --- | --- | --- |
| `DEPLOY_HOST` | Yes | Server hostname or IP address |
| `DEPLOY_USER` | Yes | SSH user with Docker access |
| `DEPLOY_SSH_KEY` | Yes | Private SSH key for the deploy user |
| `DEPLOY_PATH` | Yes | Server directory containing the Compose file, for example `/opt/432` |
| `DEPLOY_PORT` | No | SSH port, defaults to `22` |
| `DEPLOY_SERVICE` | No | Compose service to restart, defaults to `server` |
| `DEPLOY_COMPOSE_FILE` | No | Compose file name if not `docker-compose.yml`, for example `docker-compose.production.yml` |
| `GHCR_USERNAME` | No | GHCR username when the package is private |
| `GHCR_TOKEN` | No | GHCR token with package read access when the package is private |

When all required deploy secrets are present, pushes to `main` build and push `ghcr.io/432sk/432:latest`, SSH to the server, run `docker compose pull server`, and restart the service with `docker compose up -d server`.

### Docker Database Persistence and Backups

The default Docker Compose setup stores SQLite data in the named Docker volume mounted at `/var/lib/432`. The app uses:

```env
DB_FILENAME=/var/lib/432/data.sqlite
```

Rebuilding or replacing the `server` container does not remove domains, links, users, or subscriptions as long as the `db_data_sqlite` volume is kept.

Data is deleted if you remove the volume, for example:

```sh
docker compose down -v
docker volume rm 432_db_data_sqlite
```

Create a SQLite volume backup:

```sh
docker run --rm -v 432_db_data_sqlite:/data -v "$PWD/backups:/backup" alpine sh -c 'cp /data/data.sqlite /backup/data-$(date +%Y%m%d-%H%M%S).sqlite'
```

Restore a backup while the app is stopped:

```sh
docker compose down
docker run --rm -v 432_db_data_sqlite:/data -v "$PWD/backups:/backup" alpine sh -c 'cp /backup/data.sqlite /data/data.sqlite'
docker compose up -d
```

For production, use Postgres with managed backups or scheduled database dumps.

## API

API documentation is kept in the repository:

[View API documentation →](https://github.com/432sk/432/blob/main/docs/api.md)

Local file: [docs/api.md](./docs/api.md)

## Configuration

The app is configured with environment variables. You can pass variables directly or create a `.env` file. See [`.example.env`](./.example.env) for a complete example.

All variables are optional except `BETTER_AUTH_SECRET`, which is required in production.

### CorePass passkeys

1. Install the dependencies with `npm install` and run `npm run migrate` before starting the upgraded server. The migration adds passkeys, Core ID bindings and recovery challenges to the existing Better Auth database.
2. Set `BETTER_AUTH_URL` to the canonical public HTTPS origin, for example `https://432.sk`. Use the same hostname for `DEFAULT_DOMAIN`. CorePass contacts that hostname directly over HTTPS. Localhost is useful for browser tests, but a phone cannot reach a developer's localhost this way.
3. Forward `/api/auth/*`, `/api/corepass/status`, `/webauthn/data` (HEAD and POST), `/webauthn/restore`, `/webauthn/restore/init` and `/webauthn/restore/complete` (POST) without caching, redirects or an interactive proxy challenge. Preserve cookies, the request body and the CorePass signature headers.
4. Open `/login` and follow the [CorePass passkey setup manual](https://corepass.net/passkey/). Choose **Create an account**, then **Create passkey**. Select CorePass, approve sharing your Core ID and return to the same browser. For subsequent visits choose **Sign in with CorePass**.
5. For a lost passkey, select **Recover account**. Scan the QR code or choose **Open CorePass** on the phone. Approve with the original Core ID, return to the browser that started recovery and add a replacement passkey. Approval ends existing sessions. The previous passkey is removed after the replacement is registered.

CorePass passkeys are the only way to sign in or register. To grant administrator access, add the account's full Core ID to `ADMIN_COREIDS`. Separate multiple IDs with commas. Matching is case-insensitive. Restart the app with the updated environment to apply additions or removals to both sessions and API keys.

**Upgrading an existing installation**

Before upgrading, replace any administrator aliases with the corresponding Core IDs in `ADMIN_COREIDS`. An empty list disables administrator access for all CorePass accounts, including those previously promoted through an alias.

Previous Google and wallet sessions no longer grant access to the site. Existing accounts, links and API keys stay in the database. Creating a CorePass account does not transfer ownership of existing links, Pro memberships or admin privileges. Plan access for existing users and administrators before deploying this change.

Run `npm test` for the HTTP and protocol tests. To exercise the mobile UI, install the test browsers with `npx playwright install chromium webkit` and run `npm run test:corepass:browser`. These tests use a disposable SQLite database, simulated device credentials and real server verification.

### Environment variables

You can use files for variables by appending `_FILE` to the variable name. Example:

```env
BETTER_AUTH_SECRET_FILE=/path/to/secret_file
```

| Variable | Description | Default | Example |
| -------- | ----------- | ------- | ------- |
| `BETTER_AUTH_SECRET` | Better Auth secret. Use a long random string. | - | - |
| `BETTER_AUTH_URL` | Canonical HTTPS origin used by CorePass and the browser | derived from `DEFAULT_DOMAIN` | `https://432.sk` |
| `PORT` | App port | `3000` | `8888` |
| `SITE_NAME` | Site name | `432` | `432` |
| `DEFAULT_DOMAIN` | Main app domain | `localhost:3000` | `432.sk` |
| `DOMAINS_PAYTO` | Optional comma-separated Pro domains for `payto://` links | - | `payto.sk,pay.example.com` |
| `DOMAINS_IPFS` | Optional comma-separated Pro domains for `ipfs://` links | - | `ipf.sx,ipfs.example.com` |
| `DOMAINS_MAGNET` | Optional comma-separated Pro domains for `magnet:` links | - | `mgn.sk,magnet.example.com` |
| `ADDITIONAL_DOMAINS` | Comma-separated generic domains available to everyone for every link type | - | `go.example.com,s.example.com` |
| `LINK_LENGTH` | Generated short-address length | `6` | `8` |
| `ANONYMOUS_LINK_EXPIRATION_DAYS` | Retention for links created without an account | `30` | `30` |
| `FREE_LINK_EXPIRATION_DAYS` | Maximum lifetime for free-account links | `120` | `120` |
| `LINK_CUSTOM_ALPHABET` | Alphabet for generated addresses | built-in | `abcABC123` |
| `DISALLOW_ANONYMOUS_LINKS` | Require login to create links | `false` | `true` |
| `TRUST_PROXY` | Trust reverse proxy headers | `true` | `false` |
| `DB_CLIENT` | Database client: `pg`, `mysql2`, `sqlite3`, or `better-sqlite3` | `better-sqlite3` | `pg` |
| `DATABASE_URL` | Complete Postgres/MySQL connection URI; overrides the individual connection variables below | - | `postgresql://…` |
| `DB_FILENAME` | SQLite database path | `db/data` | `/var/lib/432/data.sqlite` |
| `DB_HOST` | Postgres/MySQL host | `localhost` | `postgres` |
| `DB_PORT` | Postgres/MySQL port | `5432` | `3306` |
| `DB_NAME` | Postgres/MySQL database name | `432` | `432` |
| `DB_USER` | Postgres/MySQL user | `postgres` | `postgres` |
| `DB_PASSWORD` | Postgres/MySQL password | - | - |
| `DB_SSL` | Use SSL for database connection | `false` | `true` |
| `DB_POOL_MIN` | Minimum DB pool size | `0` | `2` |
| `DB_POOL_MAX` | Maximum DB pool size | `10` | `20` |
| `REDIS_ENABLED` | Enable Redis | `false` | `true` |
| `REDIS_HOST` | Redis host | `127.0.0.1` | `redis` |
| `REDIS_PORT` | Redis port | `6379` | `6379` |
| `REDIS_PASSWORD` | Redis password | - | - |
| `REDIS_DB` | Redis DB number | `0` | `1` |
| `SERVER_IP_ADDRESS` | Displayed IP target for custom-domain DNS setup | - | `1.2.3.4` |
| `SERVER_CNAME_ADDRESS` | Displayed CNAME target for custom-domain DNS setup | - | `custom.432.sk` |
| `CUSTOM_DOMAIN_USE_HTTPS` | Generate HTTPS custom-domain links | `false` | `true` |
| `CLOUDFLARE_CLIENT_ID` | Cloudflare OAuth client ID | - | - |
| `CLOUDFLARE_CLIENT_SECRET` | Cloudflare OAuth client secret | - | - |
| `CLOUDFLARE_REDIRECT_URI` | Cloudflare OAuth redirect URI | - | `https://432.sk/api/cloudflare/callback` |
| `CLOUDFLARE_EMAIL_ENABLED` | Send Pro expiration reminders with Cloudflare Email Sending | `false` | `true` |
| `CLOUDFLARE_EMAIL_ACCOUNT_ID` | Cloudflare account ID used by Email Sending | - | `023e...` |
| `CLOUDFLARE_EMAIL_API_TOKEN` | Secret API token with Email Sending permission | - | - |
| `CLOUDFLARE_EMAIL_FROM` | Verified `432.sk` sender for expiration reminders | `notifications@432.sk` | `notifications@432.sk` |
| `CLOUDFLARE_EMAIL_FROM_NAME` | Sender display name for expiration reminders | `432` | `432` |
| `PRO_EXPIRATION_NOTICE_DAYS` | Days before Pro expiration to send the reminder | `7` | `7` |
| `APP_ORIGIN` | Public app origin for canonical URLs, sharing images, the sitemap and popup messages | - | `https://432.sk` |
| `ENABLE_RATE_LIMIT` | Enable rate limiting | `false` | `true` |
| `MAIL_ENABLED` | Enable email functionality used by reports | `false` | `true` |
| `MAIL_HOST` | SMTP host | - | - |
| `MAIL_PORT` | SMTP port | `587` | `465` |
| `MAIL_SECURE` | Use SMTP TLS | `false` | `true` |
| `MAIL_USER` | SMTP user | - | - |
| `MAIL_FROM` | Sender email | - | `432 <support@432.sk>` |
| `MAIL_PASSWORD` | SMTP password | - | - |
| `REFUND_EMAIL_SERVICE` | Optional Nodemailer service for refund emails; leave empty to use the configured SMTP server | - | `Gmail` |
| `REFUND_EMAIL_FROM` | Sender address for refund-request emails | `refunds@432.sk` | `refunds@example.com` |
| `REFUND_EMAIL_FROM_NAME` | Sender display name for refund-request emails | `432 Refunds` | `Example Refunds` |
| `REPORT_EMAIL` | Abuse report recipient | - | `reports@432.sk` |
| `CONTACT_EMAIL` | Public support contact | - | `support@example.com` |
| `GIT_URL` | Repository URL. Footer repository links and API docs links are hidden when empty. | - | `https://github.com/432sk/432` |
| `PRO_MEMBERSHIP` | Enable Pro membership UI | `false` | `true` |
| `PRO_PRICE` | USDX per 30 days of Pro. Yearly costs ten times this amount. | `10` | `10` |
| `PRO_CURRENCY` | CorePort quote currency for USDX | `USD` | `USD` |
| `COREPORT_URL` | Optional CorePort URL; override for testing | `https://coreport.net` | `https://test.coreport.example` |
| `COREPORT_CORE_ID` | Plain CorePort payment receiver Core ID | - | `CB1958...` |
| `COREPORT_LINK_KEY` | Optional server-side link signing key registered for `COREPORT_CORE_ID` | - | - |
| `COREPORT_SETTLEMENT_CURRENCY` | Required settlement asset for all checkouts | `USDX` | `USDX` |
| `COREPORT_WEBHOOK_URL` | CorePort webhook URL | derived from `BETTER_AUTH_URL` | `https://432.sk/api/coreport/webhook` |
| `COREPORT_WEBHOOK_JWKS_URL` | CorePort JWKS URL | derived from `COREPORT_URL` | - |
| `COREPORT_WEBHOOK_VERIFY_KEY_JWK` | Static CorePort webhook verification JWK | - | `{...}` |
| `PAYMENT_COLLECTOR_COREID` | Optional portal fee collector for paid links; no portal fee is applied when empty | - | `cb71dda...` |
| `PAYMENT_PORTAL_FEE_PERCENT` | Portal share of paid-link payments, a whole percentage from 0 to 99 | `2` | `2` |
| `PAID_LINK_MAX_AMOUNT` | Maximum paid-link price in USDX | `10` | `10` |
| `ADMIN_COREIDS` | Comma-separated Core IDs of administrators | - | `CB…` |

## CorePort payments in USDX

1. Run `npm run migrate` before serving traffic. The `coreport_checkouts` table binds each checkout to a Pro account or paid link, its price, the receiving Core ID and any portal split. Finish outstanding checkouts from the previous release before switching. The new webhook needs a checkout reference.
2. Set `BETTER_AUTH_URL` to the public HTTPS origin and `COREPORT_URL` to `https://coreport.net` for production. Set `COREPORT_CORE_ID` to the Pro merchant's mainnet Core ID. Paid links use the creator's receiving Core ID.
3. Allow CorePort to reach `POST /api/coreport/webhook` over HTTPS. Set `COREPORT_WEBHOOK_URL` if it differs from the default. Check that the selected CorePort instance publishes its ES256 key at `/.well-known/jwks.json` or configure its trusted JWKS URL or public JWK. Checkout stops before redirecting the payer when 432 cannot load a verification key.
4. For signed links, set `COREPORT_LINK_KEY` to the key registered for the Pro merchant with CorePort (at least 32 characters). 432 only signs links for that receiver. Automatic returns for unsigned links require CorePort to allow the return hostname. Payers can also go Back to 432 in the same browser.

Set `PRO_PRICE=10` in existing deployment environments to adopt the new base price. The Pro page offers three one-time purchases.

| Checkout choice | Default price | Time added |
| --- | --- | --- |
| Monthly | 10 USDX | 30 days |
| Yearly | 100 USDX | 360 days, including 60 free days |
| Custom amount | 5 USDX as an example | 15 days at the monthly rate |

Yearly charges for ten 30-day periods and credits twelve. The server fixes the selected price and term when it creates the checkout. The verified CorePort webhook credits that term once, even if pricing changes while payment is pending. Custom amounts and existing checkouts without a fixed term use the monthly rate saved at checkout. Renewals extend the current paid-through date while active or in grace.

The payment link quotes USD, selects PayTo in USDX and requires strict USDX settlement. CorePort may add processing fees at checkout. Paid-link earnings use the verified seller payout after the configured split.

A browser return can arrive before the signed webhook. 432 waits for confirmation and ties the return to a per-browser HTTP-only cookie for 24 hours. Each successful paid-link checkout authorizes one redirect. 432 removes unpaid checkouts after seven days. Run `node --test test/coreport*.test.js` to test with a disposable signing key and SQLite database.

## Cloudflare Customer DNS Setup

Create a public Cloudflare OAuth client with authorization-code flow, client secret authentication, and redirect URI:

```text
https://432.sk/api/cloudflare/callback
```

Required Cloudflare scopes:

```text
zone.zone.read
zone.dns.edit
```

When a logged-in Pro user clicks **Cloudflare** for a saved custom domain, the app opens Cloudflare authorization in a popup. After approval, the backend exchanges the code, finds the customer's Cloudflare zone, and creates a DNS-only CNAME record to `SERVER_CNAME_ADDRESS` when set, otherwise to `DEFAULT_DOMAIN`.

The browser never supplies zone IDs, record names, record targets, Cloudflare passwords, Global API keys, or manually-created API tokens.

## Themes and Customizations

### Branding and search

The [wordmark](./static/images/logo.svg) and [compact icon](./static/images/favicon.svg) are editable SVGs. After changing them, run `node scripts/brand-assets.mjs` to rebuild the browser and app icons and the 1200 × 630 [sharing image](./static/images/card.png). This uses the project's local Playwright Chromium installation (`npx playwright install chromium`).

Set `APP_ORIGIN` to the public site origin, such as `https://432.sk`. Canonical links and social cards fall back to `BETTER_AUTH_URL`, then `DEFAULT_DOMAIN`. Serve `/robots.txt` and `/sitemap.xml` through the app so both use that origin. The sitemap includes public portal pages and directory categories with visible links. Account pages, filtered lists, individual short links and QR pages request exclusion from indexing.

### Custom overrides

You can add styles, images, and view overrides inside the [`custom`](./custom) folder.

```text
custom/
├─ css/
│  ├─ custom.css
├─ images/
│  ├─ logo.svg
├─ views/
│  ├─ partials/
│  │  ├─ footer.hbs
│  ├─ 404.hbs
```

- `custom/css`: additional CSS files. A `styles.css` file replaces the default stylesheet.
- `custom/images`: images served from `/images`.
- `custom/views`: Handlebars templates that follow the structure in [`server/views`](./server/views).

When using Docker, mount the `custom_data` volume at `/432/custom`.

## Contributing

Pull requests are welcome. For bugs and feature requests, use the [GitHub issue templates](https://github.com/432sk/432/issues/new/choose).

## License

Licensed under [CORE License](LICENSE).
