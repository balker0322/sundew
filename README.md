# Sundew

Sundew is a production-oriented, multi-tenant personal finance application built
on **double-entry ledger** principles.

- **PocketBase** — database + auth + row-level security
- **FastAPI** — API gateway / business-logic orchestrator (Pydantic v2, uv)
- **Next.js 14** (App Router, TypeScript, Tailwind) — web UI
- **nginx** — reverse proxy (single public entry point)
- **Docker Compose** — containerized deployment

Every financial movement is a double-entry transaction anchored by four nodes:
`source_location`, `source_budget`, `destination_location` and
`destination_budget`. Money never appears or vanishes — income sources and
expense sinks are "special" outside-world locations, while real accounts (bank,
cash) are `internal`. An internal account can be marked **illiquid** (locked
savings, a loan, a credit card): it still counts toward net worth but not toward
available cash. All balance / cash-flow math runs in FastAPI and is delivered as
pre-computed payloads to the UI.

The web UI is a responsive **app shell with a sidebar** (desktop) and a drawer
(mobile). It ships with a **Settings** page covering profile, password changes,
which locations are tracked, light/dark/system appearance, and
**personal access tokens** for scripted API access.

## Architecture

```
                        +---------------------------------------------+
                        |         Browser (http://localhost:41302)    |
                        +----------------------+----------------------+
                                               |
                                    HTTP / REST Requests
                                               v
                        +---------------------------------------------+
                        |              nginx (reverse proxy)          |
                        +-----------+------------------+--------------+
                                    |                  |
                         /  ->  nextjs:3000    /api/ -> fastapi:8000
                                                      |
                                          POCKETBASE_URL
                                          (internal, direct)
                                                      v
                                              pocketbase:8090
                                      (SQLite, auth JWT, API rules)
```

## Repository layout

```
.
├── docker-compose.yml        # pocketbase + fastapi + nextjs + nginx
├── nginx/default.conf        # reverse-proxy configuration
├── .env.example              # single env template (copy to .env)
├── backend/                  # FastAPI gateway (uv project)
│   ├── app/
│   │   ├── core/             # settings, PocketBase client & auth deps
│   │   ├── models/           # domain models + pydantic schemas
│   │   ├── routers/          # auth, locations, budgets, transactions, analytics
│   │   ├── services/         # ledger validation + aggregation/calculation
│   │   └── main.py
│   ├── scripts/              # bootstrap_pb.py (collections + API rules)
│   └── tests/                # pytest suite (hermetic, fake PocketBase)
└── frontend/                 # Next.js 14 UI
    ├── src/app/              # (auth) login, (dashboard) overview/transactions/locations/budgets
    ├── src/components/       # ui, forms (transaction modal), charts
    ├── src/lib/              # api client, types, utils
    ├── src/hooks/            # useAuth
    └── tests/                # vitest suite
```

## Prerequisites

- Docker + Docker Compose
- [uv](https://docs.astral.sh/uv/) (backend dev / tests)
- Node.js ≥ 20 (frontend dev / tests)

## Quick start

```bash
docker compose up -d --build
```

All defaults live in `docker-compose.yml`, so no `.env` is required to start.
Copy `.env.example` to `.env` only when you want to override the defaults
(ports, data path, or superuser credentials).

Services:

| URL | Purpose |
|---|---|
| http://localhost:41302/sundew | nginx — UI + API + PB admin (single entry point) |
| http://localhost:41302/sundew/api/… | FastAPI through the proxy |
| http://localhost:41302/sundew/_/ | PocketBase admin console |
| http://localhost:34349 | Next.js (direct) |
| http://localhost:42951 | FastAPI (direct, docs at `/docs`) |
| http://localhost:20062 | PocketBase (direct) |

Host ports are configured in `docker-compose.yml` with optional `.env`
overrides (`NGINX_PORT`, `NEXTJS_PORT`, `API_PORT`, `POCKETBASE_PORT`) and
deliberately use high, non-standard numbers to reduce collisions. The container-internal ports stay fixed (`nextjs:3000`,
`fastapi:8000`, `pocketbase:8090`), so only the host mappings need editing.
The UI is built with `NEXT_PUBLIC_BASE_PATH=/sundew` and calls the API
same-origin under `<basePath>/api/v1`, so no host/port is baked into the
browser bundle. nginx forwards both prefixed (`/sundew/...`) and prefix-stripped
(`/`, `/api/...`) requests correctly.

### Mounting under a subpath (Tailscale Serve)

The production URL is `https://<tailscale-host>/sundew`. Configure
Tailscale Serve so `/sundew` proxies to the nginx host port (`41302` by
default); either target form works:

```bash
# Tailscale strips /sundew before forwarding to nginx
tailscale serve --bg --set-path /sundew http://localhost:41302

# ...or preserve it (nginx accepts both)
tailscale serve --bg --set-path /sundew http://localhost:41302/sundew
```

A different slug or host only requires rebuilding `nextjs` with
`NEXT_PUBLIC_BASE_PATH=/your-slug` (and using that mount path at the proxy).

## Initial setup (PocketBase)

PocketBase data is stored on the host via a bind mount at `$PB_DATA_DIR`
(see `.env`), so it survives container restarts.

1. **Create the superuser** — PocketBase ≥ 0.23 does not allow creating
   superusers over the REST API, so use the container CLI:

   ```bash
   docker compose exec pocketbase /usr/local/bin/pocketbase superuser upsert admin@example.com 'your-strong-password' --dir=/pb_data
   ```

   > Alternative: uncomment `PB_ADMIN_EMAIL` / `PB_ADMIN_PASSWORD` in
   > `docker-compose.yml`; the image creates the superuser on boot.

2. **Create the collections + API rules** (`locations`, `budgets`,
   `entries`, `journal`, `commodities`, `prices`, `api_keys`, `mcp_endpoints`,
   `app_config`), all scoped to `@request.auth.id`:

   ```bash
   docker compose exec -e PB_SUPERUSER_EMAIL=admin@example.com \
     -e PB_SUPERUSER_PASSWORD='your-strong-password' \
     fastapi python scripts/bootstrap_pb.py
   ```

   Prefer the script over pasting `backend/scripts/pb_schema.json` into the
   Admin UI — that file uses the legacy `schema` format, while current
   PocketBase expects `fields`.

3. **Use the app** — open http://localhost:41302/sundew, create an account, then add
   locations (an `internal` account, an `income` source, an `expense` sink) →
   budgets → transactions. The dashboard shows net worth, income/expense and
   real-time balances.

## Backup & restore

Settings → **Backup** exports a single portable file, `sundew_backup_<date>.json.gz`
(gzip-compressed JSON). It captures the **whole account**, not just the ledger:

- profile settings — base currency, the reconciliation parameters, and your
  per-feed **API keys** (e.g. CoinGecko), keyed by feed name;
- locations with their type and liquidity flag, and budgets with their
  hierarchy;
- your account's commodities (symbol, name, kind, precision, source and the
  source's own id) and every stored price;
- every entry with its ordered postings (location, budget, commodity, signed
  quantity), so movements, trades and reconciliation adjustments all round-trip.

The bundle uses **natural keys** (location/budget names, commodity symbols)
rather than database ids, so it can be restored into any account on any
instance. Restoring is **preview-first**: the dialog shows the bundle's counts
against your current ones before you commit. It **replaces** the account's
entries, prices, locations, budgets and commodities — because commodities are
per-user, the bundle carries them and they are recreated (never matched against
a shared catalogue). Progress streams over server-sent events, so large
restores stay responsive.

## Money Manager workbook import

The Entries page offers **Import Money Manager**, which ingests the
`.xlsx` workbooks exported by the Money Manager (Realbyte) app. Its worksheet
layout is parsed positionally:

```
Period, Accounts, Category, Subcategory, Note, PHP, Income/Expense, ...
```

Each row is transformed to a double-entry movement, mirroring the legacy sync
script's semantics:

- `Exp.`         → money spent from `Accounts` (a location) under `Category` (a
  budget) into the `Expense` sink.
- `Income`       → money received into `Accounts`, from the `Income` source
  under the `Payroll` budget, landing in `Unallocated`.
- `Transfer-Out` → money moved between two accounts; `Category` names the
  receiving account and both sides stay in `Unallocated`. The matching
  `Transfer-In` mirror row is **skipped** so each transfer is recorded once.
- Category icons (`🍜 Weekly Budget`) are stripped by name cleaning, missing
  locations/budgets are auto-created (suggested types overridable in the
  preview), and existing movements are skipped — importing the same workbook
  again is a no-op.

## "Only after last" import gate

The Money Manager importer has an **append-only gate** that is **on by
default**. When enabled, the preview and commit only consider rows dated
*strictly after* the user's latest recorded transaction:

- Rows dated **on or before** the latest transaction day are dropped and
  reported in a separate `rows_to_skip_before_last` bucket (preview shows an
  amber notice with the reference date, and the result summary reports the
  count).
- The whole last calendar day is excluded, so re-importing a period file that
  overlaps your ledger never recreates or alters old history — even rows whose
  note/amount changed locally.
- An empty ledger has no reference date, so the gate is a no-op and the whole
  file imports.
- Turn the toggle **off** in the import dialog to import a full file, relying
  on the natural-key duplicate skip described above.

The flag travels as `only_after_last=true|false` on the
`/entries/import/money-manager/preview` and `/entries/import/money-manager`
form payloads (default `true`); responses expose the counts via
`rows_to_skip_before_last` / `skipped_before_last` and the reference date via
`last_transaction_date`.

## Name cleaning

Location and budget names are normalised on create, rename and file import:
whitespace runs collapse to one space, characters outside `A-Z a-z 0-9` are
removed (ASCII only), edges are trimmed, and names that clean to empty are
rejected. E.g. `"  BPI   Credit - Card "` is stored as `"BPI Credit Card"`.
Existing records are not rewritten retroactively.

## Visible ledger & off-books

Money lives at `(location, budget)` slots. The overview shows the **tracked**
region: money whose location is an `internal` account. Every budget is always
included, so `Σ tracked location cells == Σ tracked budget cells` holds by
construction, and a "Books balanced" indicator asserts it.

- A location's **type** decides what counts. `internal` locations are tracked;
  `income` and `expense` nodes feed the income/expense charts; a `system`
  location (the successor to the old per-location "excluded" switch) is a node
  you keep off-books. Off-books balances never appear in the tracked totals,
  the net-worth figure or the income/expense charts.
- Location types are changed from **Settings → Tracking** (and chosen when you
  create a location on the Locations page); budgets have no include/exclude
  setting at all.
- Within the internal region, the per-location `liquid` flag splits **net
  worth** (all internal balances) from **available cash** (liquid only).
  Illiquid internal accounts — lock-ups, money lent, credit cards — still move
  net worth but are left out of available cash, and the overview shows an
  "Available" card whenever such accounts exist. `liquid` only applies to
  internal locations; it is ignored (and stored `true`) for every other type.
- This is the reconciliation mechanism: seed a non-zero start or park a forced
  adjustment by moving money into a `system` "Reconciler" location. Such
  movements affect tracked balances without showing as income/expense.
- Income/expense stay type-based (`income` source / `expense` sink) and roll up
  to top-level budgets. Flows into or out of `system` locations are not
  income/expense.
- The transaction form always lists system locations and every budget.

## Commodities & price feeds

Commodities are **per account**: there is no global catalogue. **Settings →
Commodities** (`/settings/commodities`) lists the commodities your account uses,
each with the source it was added from, its last-known price in your base
currency and when it was observed. It is a feed check for now: its prices are
not (yet) wired into holdings or any ledger summary.

- **Add a commodity** by searching a source live — nothing is stored until you
  pick one. Currencies come from open.er-api.com (named via frankfurter.dev),
  crypto from CoinGecko (matched by coin, so `ref` disambiguates tickers), and
  stocks from the Nasdaq symbol list. The chosen row records its `source`
  (`open_er_api`, `coingecko`, `nasdaq`, …) and the source's own `ref`.
- A commodity's price is fetched **from its own source** on demand (single or
  via **Fetch all**); `POST /commodities/{id}/refresh` returns the updated row
  plus any feed errors, and `POST /commodities/refresh` values every feedable
  commodity in one pass.
- **CoinGecko API key** — keyless CoinGecko requests share a small per-IP pool
  (~10-30 calls/min), so **Settings → Price feeds** lets you store a free Demo
  key (sent as the `x-cg-demo-api-key` header) to raise your own limit. The key
  is per account, write-only, and never returned by the API.
- A currency, crypto or stock commodity is feedable; `other` commodities only
  show a manually set price. Removing a commodity is refused while it is your
  base currency or is referenced by entries or prices, so history is never
  orphaned.
- Feeds quote against a USD pivot, so `price_in_base(C) = usd_value(C) /
  usd_value(base)`; stocks are quoted in USD and triangulated the same way as
  crypto. Each fetch stores one row for today, keeping prior days.

Existing ledgers are migrated with
`backend/scripts/migrate_commodities_per_user.py`: it gives every account its
own copies of the commodities its entries/prices already reference (run it with
PocketBase stopped — see the script's docstring).

## Settings & personal access tokens

The **Settings** page (`/settings`) groups account maintenance:

- **Profile** — change your username (email is set at registration).
- **Price feeds** — store an optional CoinGecko Demo API key so live crypto
  prices use your own quota instead of the shared keyless pool, with a **Test
  connection** button that probes the feed (and validates a typed key) before
  you save.
- **Password** — change it while signed in. The session token is rotated
  automatically and you stay signed in on the current device.
- **Tracking** — set the type of each location (`internal` / `income` /
  `expense` / `system`), which decides whether it counts toward tracked
  balances, and toggle whether each internal account counts as **available
  cash**. Budgets are always included and need no settings here.
- **Appearance** — light, dark or system theme. The preference is remembered
  per browser; the sidebar has a quick light/dark toggle.
- **API keys** — create named personal access tokens for scripted access.
- **MCP** — create remote Model Context Protocol endpoints with a random-slug
  URL, read-only by default with an optional write-access toggle.

API keys are random strings prefixed `sd_live_`. Only a SHA-256 digest is
stored in PocketBase and the plaintext is shown exactly once. Data endpoints
(`/locations`, `/budgets`, `/entries`, `/analytics`, import/backup)
accept either `Authorization: Bearer <jwt>` or `X-API-Key: <key>`; auth and
account endpoints always require a real JWT.

Validating an API key needs a server-side superuser, so the gateway must be
started with `PB_SUPERUSER_EMAIL` / `PB_SUPERUSER_PASSWORD` set (the same
credentials used by the bootstrap script). `docker compose` forwards them from
the root `.env`.

```bash
# Example: fetch your tracked balances with an API key
curl -H "X-API-Key: sd_live_..." http://localhost:41302/api/v1/analytics/balances
```

## MCP endpoints

**Settings → MCP** lets an account create remote
[Model Context Protocol](https://modelcontextprotocol.io) endpoints so AI
clients can read — and optionally change — the ledger over Streamable HTTP.

- Creating an endpoint gives it a random, unguessable **slug** and shows the
  full URL, e.g. `<public_url>/api/v1/mcp/<slug>`. The URL itself is the
  credential: anyone with it can use the endpoint until it is revoked.
- Endpoints are **read-only by default**. They advertise `get_overview`,
  `get_balances`, `get_holdings`, `get_cashflow`, the series helpers and the
  `list_*` tools. Enabling **Allow write access** (per endpoint, with a
  confirmation) additionally exposes `create_entry`, `update_entry`,
  `delete_entry`, location/budget CRUD and `adjust_slot`.
- The transport speaks JSON-RPC 2.0 over HTTP (`initialize`, `ping`,
  `tools/list`, `tools/call`; notifications return `202`). Read-only endpoints
  both hide and reject write tools server-side.
- The full URL uses the admin-configured **Public URL** when set, otherwise the
  origin of the request that created the endpoint.
- The gateway resolves slugs with the same superuser credentials used for API
  keys, so `PB_SUPERUSER_EMAIL` / `PB_SUPERUSER_PASSWORD` must be set. Re-run
  the bootstrap script after upgrading so the `mcp_endpoints` collection is
  created.

```bash
# Example: list tools on a read-only endpoint
curl -X POST https://finance.example.com/sundew/api/v1/mcp/<slug> \
  -H 'Content-Type: application/json' \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'
```

## Admin account & configuration

The first account to register — or, on an existing install, the first account
to log in after the bootstrap script adds `app_config` — becomes the **admin**.
Admin accounts are a superset of normal accounts: every ledger, settings and
reporting feature works unchanged, and the sidebar additionally shows
**Administration → Admin** (`/admin`).

- **Admin-only configuration page** — `/admin` manages install-wide variables.
  It includes the **public URL** (`public_url`) plus any extra name/value
  configuration variables. The page and API reject non-admin accounts.
- **Backend enforcement** — `/api/v1/admin/config` (`GET`/`PUT`) requires a
  signed-in JWT whose user owns the singleton `app_config` record; other users
  get `403`.
- **Atomic first-admin claim** — the `app_config` record id is fixed
  (`sundewconfig001`). PocketBase API rules allow any authenticated account to
  create only that id as themselves as admin, so the first account claims it
  and all later attempts collide on the primary key. Updating the `admin`
  relation is forbidden, and the record cannot be deleted through the API.
- **Upgrading an existing deployment** — re-run the bootstrap script so the
  `app_config` collection and its rules exist:

  ```bash
  docker compose exec -e PB_SUPERUSER_EMAIL=admin@example.com \
    -e PB_SUPERUSER_PASSWORD='your-strong-password' \
    fastapi python scripts/bootstrap_pb.py
  ```

  Then sign in with the account that should own the configuration.

## Environment configuration

Defaults are committed in `docker-compose.yml`; `.env` at the repository root
is an **optional** override file (template: `.env.example`).

| Variable | Used by | Example |
|---|---|---|
| `PB_DATA_DIR` | docker compose (bind mount) | `/var/lib/sundew/pb_data` |
| `NGINX_PORT` | docker compose (host port for nginx) | `41302` |
| `NEXTJS_PORT` | docker compose (host port for Next.js) | `34349` |
| `API_PORT` | docker compose (host port for FastAPI) | `42951` |
| `POCKETBASE_PORT` | docker compose (host port for PocketBase) | `20062` |
| `NEXT_PUBLIC_BASE_PATH` | docker compose (UI build arg; path prefix) | `/sundew` |
| `NEXT_PUBLIC_API_URL` | docker compose (optional UI build arg; defaults to same-origin `<basePath>/api/v1`) | unset |
| `POCKETBASE_URL` | backend local dev | `http://127.0.0.1:20062` |
| `ENVIRONMENT` | backend local dev | `development` |
| `CORS_ORIGINS` | backend local dev (JSON array) | `["http://localhost:34349","http://localhost:41302"]` |
| `PB_SUPERUSER_EMAIL` / `PB_SUPERUSER_PASSWORD` | bootstrap script + API-key and MCP-slug validation at runtime (required for those features, not committed) | `admin@example.com` |

Notes:

- **Docker** sets per-service env in `docker-compose.yml`
  (e.g. `POCKETBASE_URL=http://pocketbase:8090`); the backend reads
  `POCKETBASE_URL` from the root `.env` only when run locally.
- **Host ports** are interpolated by docker compose from the four `*_PORT`
  variables above. Change them if they collide; keep `POCKETBASE_URL` and
  `CORS_ORIGINS` in `.env` in sync for local dev. Changing
  `NEXT_PUBLIC_BASE_PATH` or `NEXT_PUBLIC_API_URL` requires rebuilding
  `nextjs` (they are build-time args).
- The **bootstrap script** reads real environment variables — export them or
  pass `-e` as shown above; it does not read `.env`.
- Local **frontend** dev: create `frontend/.env.local` with
  `NEXT_PUBLIC_API_URL=http://localhost:42951/api/v1` (or `:41302` via proxy).
  Leave `NEXT_PUBLIC_BASE_PATH` unset for local dev so the UI stays at `/`.

## Local development

```bash
# PocketBase schema (after creating the superuser)
POCKETBASE_URL=http://127.0.0.1:20062 \
PB_SUPERUSER_EMAIL=admin@example.com \
PB_SUPERUSER_PASSWORD='your-strong-password' \
uv run python backend/scripts/bootstrap_pb.py

# Backend API (from backend/)
uv sync
uv run uvicorn app.main:app --reload

# Frontend (from frontend/, after NEXT_PUBLIC_API_URL in .env.local)
npm install
npm run dev
```

## Tests

```bash
# Backend (hermetic — no PocketBase needed)
cd backend && uv run pytest

# Frontend
cd frontend && npm test        # or: npx vitest run
```

## Deployment

`.github/workflows/deploy.yaml` deploys automatically on every push to `main`
(and can be run manually from the Actions tab) using a **self-hosted GitHub
Actions runner** installed on the server.

Server prerequisites:

1. A self-hosted runner is registered for this repository on the server.
2. Docker Compose is available to the runner user, and that user has permission
   to run Docker.
3. PocketBase schema bootstrap runs automatically on every deploy. If you
   configure the optional `PB_SUPERUSER_EMAIL` / `PB_SUPERUSER_PASSWORD`
   repository secrets, that superuser is used; otherwise the workflow creates
   or rotates a dedicated `automation@sundew.local` superuser with an
   ephemeral random password (never printed). The workflow passes the same
   credentials to both `scripts/bootstrap_pb.py` and the `fastapi` container,
   so API-key and MCP slug validation work without a server-side `.env`. On an
   already-running server, the new collections are created on the next deploy.

   To create the first human superuser for the PocketBase admin UI, run once:

   ```bash
   docker compose exec pocketbase /usr/local/bin/pocketbase superuser upsert admin@example.com 'your-strong-password' --dir=/pb_data
   ```

No pre-cloned server directory and no `.env` file are required. Each run checks
out `main` into the runner's workspace, validates `docker-compose.yml`, then
runs `docker compose up -d --build --remove-orphans` there. All non-sensitive
defaults (ports, data path) live in `docker-compose.yml`; PocketBase data is
stored on the host at `/var/lib/sundew/pb_data` unless `PB_DATA_DIR` is
overridden. Sensitive credentials such as `PB_SUPERUSER_PASSWORD` are never
committed and can be supplied as runtime environment overrides when needed.

## Data persistence & backups

PocketBase data lives on the host (never inside the container):

```bash
docker volume ls                                  # named volumes (none used for pb data)
ls -la /var/lib/sundew/pb_data              # default when PB_DATA_DIR is unset
tar czf pb_data.tgz -C "$(dirname "$PB_DATA_DIR")/pb_data" .
```

`docker compose down` keeps your data; only removing the directory (or running
`down -v` against an old named volume) wipes it.

## Troubleshooting

- **`docker compose` won't start pocketbase** — the muchobien image has no
  `curl`; the healthcheck uses `wget`. Leave it as shipped.
- **`sort=` returns 400** — PocketBase ≥ 0.40 renamed the list parameter to
  `order`; the backend already sends `order`.
- **Bootstrap says "could not authenticate"** — create the superuser first
  (CLI or Admin UI), then re-run the script.
- **PB data gone after setup** — check the host `PB_DATA_DIR` (default
  `/var/lib/sundew/pb_data`) and its permissions; verify with
  `docker compose exec pocketbase ls /pb_data`.
- **`Resource not found` / `PocketBase collections are not initialised yet`
  when uploading a backup or opening any data page** — PocketBase has no app
  collections yet. The deploy workflow now syncs them automatically on every
  deploy; re-run the workflow (or push a commit) after pulling this change.
- **404 after updating `nginx/default.conf`** — the config is bind-mounted, and
  `docker compose up -d --build` does not restart nginx when only file contents
  change. Run `docker compose restart nginx` (the GitHub deploy workflow does
  this automatically). Both `http://localhost:41302/` and
  `http://localhost:41302/sundew` then serve the UI.
