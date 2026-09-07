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
expense sinks are "special" external locations, while real accounts (bank,
cash) are `internal`. All balance / cash-flow math runs in FastAPI and is
delivered as pre-computed payloads to the UI.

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
   `transactions`), all scoped to `@request.auth.id`:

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

## Environment configuration

There is **one** `.env` at the repository root (see `.env.example`):

| Variable | Used by | Example |
|---|---|---|
| `PB_DATA_DIR` | docker compose (bind mount) | `~/data/finance-manager/pb_data` |
| `POCKETBASE_URL` | backend local dev | `http://127.0.0.1:8090` |
| `ENVIRONMENT` | backend local dev | `development` |
| `CORS_ORIGINS` | backend local dev (JSON array) | `["http://localhost:3000"]` |
| `PB_SUPERUSER_EMAIL` / `PB_SUPERUSER_PASSWORD` | bootstrap script | `admin@example.com` |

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
# Backend (49 tests, hermetic — no PocketBase needed)
cd backend && uv run pytest

# Frontend (14 tests)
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
