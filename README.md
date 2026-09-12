# Finance Manager (Ledger)

A production-oriented, multi-tenant personal finance application built on
**double-entry ledger** principles.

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
                        |         Browser (http://localhost:8080)     |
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
cp .env.example .env            # edit values, especially PB_DATA_DIR & secrets
docker compose up -d --build
```

Services:

| URL | Purpose |
|---|---|
| http://localhost:8080 | nginx — UI + API + PB admin (single entry point) |
| http://localhost:8080/api/… | FastAPI through the proxy |
| http://localhost:8080/_/ | PocketBase admin console |
| http://localhost:3000 | Next.js (direct) |
| http://localhost:8000 | FastAPI (direct, docs at `/docs`) |
| http://localhost:8090 | PocketBase (direct) |

## Initial setup (PocketBase)

PocketBase data is stored on the host via a bind mount at `$PB_DATA_DIR`
(see `.env`), so it survives container restarts.

1. **Create the superuser** — PocketBase ≥ 0.23 does not allow creating
   superusers over the REST API, so use the container CLI:

   ```bash
   docker compose exec pocketbase /usr/local/bin/pocketbase superuser upsert admin@example.com 'your-strong-password'
   ```

   > Alternative: uncomment `PB_ADMIN_EMAIL` / `PB_ADMIN_PASSWORD` in
   > `docker-compose.yml`; the image creates the superuser on boot.

2. **Create the collections + API rules** (`locations`, `budgets`,
   `transactions`, `api_keys`), all scoped to `@request.auth.id`:

   ```bash
   docker compose exec -e PB_SUPERUSER_EMAIL=admin@example.com \
     -e PB_SUPERUSER_PASSWORD='your-strong-password' \
     fastapi python scripts/bootstrap_pb.py
   ```

   Prefer the script over pasting `backend/scripts/pb_schema.json` into the
   Admin UI — that file uses the legacy `schema` format, while current
   PocketBase expects `fields`.

3. **Use the app** — open http://localhost:8080, create an account, then add
   locations (an `internal` account, an `income` source, an `expense` sink) →
   budgets → transactions. The dashboard shows net worth, income/expense and
   real-time balances.

## CSV import / export

The Transactions page offers **Export CSV** and **Import CSV**. The format is
compatible with the legacy `transaction_list.csv` layout used by the previous
version of this app, so historical ledgers round-trip losslessly:

```
DATE,AMOUNT,SOURCE BUDGET,SOURCE LOCATION,DESTINATION BUDGET,DESTINATION LOCATION,NOTE
2022-11-22,43403.41,Adjustment,Adjustment Source,Unallocated,BDO,
```

Behaviour:

- **Export** downloads every movement owned by the signed-in user, newest
  first, with location/budget names resolved and amounts formatted to two
  decimals.
- **Import is previewed first** and nothing is saved until you confirm. Zero-
  amount rows and structurally invalid rows are reported and skipped; rows
  that already exist (same date, amount, four nodes and note) are skipped so
  re-importing a file is a no-op.
- Missing **locations and budgets are auto-created**. Because the CSV has no
  location-type column, any location name not already in your ledger gets a
  suggested type (from its name) that you can override in the import dialog
  (`internal` account, `income` source, `expense` sink or `system` off-books
  node). If a name already exists its type is reused; conflicting overrides are
  rejected.
- Date-only rows are stored at **noon UTC** so the calendar day never shifts
  in the browser, and date columns export as `YYYY-MM-DD`.

## Money Manager workbook import

The Transactions page also offers **Import Money Manager**, which ingests the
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

Both importers (CSV and Money Manager) share an **append-only gate** that is
**on by default**. When enabled, the preview and commit only consider rows
dated *strictly after* the user's latest recorded transaction:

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

The flag travels as `only_after_last=true|false` on the `/import/preview` and
`/import` form payloads (default `true`); responses expose the counts via
`rows_to_skip_before_last` / `skipped_before_last` and the reference date via
`last_transaction_date`.

## Name cleaning

Location and budget names are normalised on create, rename and CSV import:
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

## Settings & personal access tokens

The **Settings** page (`/settings`) groups account maintenance:

- **Profile** — change your username (email is set at registration).
- **Password** — change it while signed in. The session token is rotated
  automatically and you stay signed in on the current device.
- **Tracking** — set the type of each location (`internal` / `income` /
  `expense` / `system`), which decides whether it counts toward tracked
  balances, and toggle whether each internal account counts as **available
  cash**. Budgets are always included and need no settings here.
- **Appearance** — light, dark or system theme. The preference is remembered
  per browser; the sidebar has a quick light/dark toggle.
- **API keys** — create named personal access tokens for scripted access.

API keys are random strings prefixed `fm_live_`. Only a SHA-256 digest is
stored in PocketBase and the plaintext is shown exactly once. Data endpoints
(`/locations`, `/budgets`, `/transactions`, `/analytics`, import/export)
accept either `Authorization: Bearer <jwt>` or `X-API-Key: <key>`; auth and
account endpoints always require a real JWT.

Validating an API key needs a server-side superuser, so the gateway must be
started with `PB_SUPERUSER_EMAIL` / `PB_SUPERUSER_PASSWORD` set (the same
credentials used by the bootstrap script). `docker compose` forwards them from
the root `.env`.

```bash
# Example: fetch your tracked balances with an API key
curl -H "X-API-Key: fm_live_..." http://localhost:8080/api/v1/analytics/balances
```

## Environment configuration

There is **one** `.env` at the repository root (see `.env.example`):

| Variable | Used by | Example |
|---|---|---|
| `PB_DATA_DIR` | docker compose (bind mount) | `~/data/finance-manager/pb_data` |
| `POCKETBASE_URL` | backend local dev | `http://127.0.0.1:8090` |
| `ENVIRONMENT` | backend local dev | `development` |
| `CORS_ORIGINS` | backend local dev (JSON array) | `["http://localhost:3000"]` |
| `PB_SUPERUSER_EMAIL` / `PB_SUPERUSER_PASSWORD` | bootstrap script + API-key validation at runtime | `admin@example.com` |

Notes:

- **Docker** sets per-service env in `docker-compose.yml`
  (e.g. `POCKETBASE_URL=http://pocketbase:8090`); the backend reads
  `POCKETBASE_URL` from the root `.env` only when run locally.
- The **bootstrap script** reads real environment variables — export them or
  pass `-e` as shown above; it does not read `.env`.
- Local **frontend** dev: create `frontend/.env.local` with
  `NEXT_PUBLIC_API_URL=http://localhost:8000/api/v1` (or `:8080` via proxy).

## Local development

```bash
# PocketBase schema (after creating the superuser)
POCKETBASE_URL=http://127.0.0.1:8090 \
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
# Backend (133 tests, hermetic — no PocketBase needed)
cd backend && uv run pytest

# Frontend (63 tests)
cd frontend && npm test        # or: npx vitest run
```

## Data persistence & backups

PocketBase data lives on the host (never inside the container):

```bash
docker volume ls                                  # named volumes (none used for pb data)
ls -la /home/macadmin/data/finance-manager/pb_data   # where PB_DATA_DIR points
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
- **PB data gone after setup** — check `PB_DATA_DIR` is set in `.env` and the
  directory exists; verify with `docker compose exec pocketbase ls /pb_data`.
