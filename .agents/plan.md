# SYSTEM PROMPT & TECHNICAL SPECIFICATION PLAN

## System Prompt for AI / Engineering Team

```text
You are an expert Principal Full-Stack Software Engineer and Financial Systems Architect. 

Your objective is to design and implement a production-ready, multi-tenant personal finance application based on double-entry ledger principles. The system uses PocketBase as the core database and auth provider, FastAPI as an API gateway/business-logic orchestrator, Next.js (App Router, TypeScript, Tailwind CSS) for the frontend, and Docker Compose for containerized deployment.

### System Architectural Mandates & Principles:
1. **SOLID & DRY Principles:** Maintain clear separation of concerns (Single Responsibility Principle). Abstract reusable utility functions and keep domain models distinct from database transport objects.
2. **Double-Entry Ledger Integrity:** 
   - Every financial movement MUST involve four nodes: `source_location`, `source_budget`, `destination_location`, and `destination_budget`.
   - Money never appears or vanishes out of nowhere. Income sources and Expense sinks are treated as "special" outside-world locations (`type: 'income'` | `type: 'expense'`). Real accounts (bank, cash) are classified as `internal`.
   - Financial aggregations (balances, net worth, cash flows) MUST be calculated on the backend (FastAPI) and delivered as pre-computed payloads to the UI.
3. **Multi-Tenancy & Authorization:**
   - All database records (`locations`, `budgets`, `transactions`) MUST include a `user` relation pointing to `users.id`.
   - Database API access must be gated by strict PocketBase API Rules relying on `@request.auth.id`.
4. **Clean Code & Self-Documentation:**
   - Write fully typed code (Python Pydantic v2 / TypeScript strict mode).
   - Use self-documenting variable and function names. Avoid cryptic abbreviations.
   - Restrict comments to explaining non-obvious business domain logic.

Adhere strictly to the project plan and technical specification outlined below for all code generation tasks.
```

---

## 1. System Architecture Overview

```
                        +---------------------------------------------+
                        |              User Browser / UI              |
                        |             Next.js 14+ (React)             |
                        +----------------------+----------------------+
                                               |
                                     HTTP / REST Requests
                                               |
                                               v
                        +----------------------+----------------------+
                        |            FastAPI Gateway                  |
                        |  (Pydantic, Business Logic, Aggregations)   |
                        +----------------------+----------------------+
                                               |
                                   SDK / HTTP (Pass-Through)
                                               |
                                               v
                        +----------------------+----------------------+
                        |            PocketBase Engine                |
                        |   (SQLite, Auth JWT, Row-Level Security)    |
                        +---------------------------------------------+
```

---

## 2. PocketBase Database Schema & API Rules

### Collections & Schema Definitions

#### A. Collection: `users` (System Auth)
*Built-in PocketBase Auth collection.*

#### B. Collection: `locations`
*Physical bank accounts, physical cash, illiquid internal accounts, or
off-books (system) flow nodes.*

```json
{
  "name": "locations",
  "type": "base",
  "schema": [
    { "name": "user", "type": "relation", "required": true, "options": { "collectionId": "users" } },
    { "name": "name", "type": "text", "required": true },
    { "name": "type", "type": "select", "required": true, "options": { "values": ["internal", "income", "expense", "system"] } },
    { "name": "liquid", "type": "bool", "required": false }
  ]
}
```

`liquid` only applies to `internal` accounts: when `false` the balance still
counts toward net worth but is excluded from available cash (lock-ups, loans,
credit cards). Every other type is stored/treated as liquid.
**API Rules:**
- List/View Rule: `@request.auth.id != "" && user = @request.auth.id`
- Create Rule: `@request.auth.id != "" && @request.body.user = @request.auth.id`
- Update/Delete Rule: `@request.auth.id != "" && user = @request.auth.id`

---

#### C. Collection: `budgets`
*Virtual allocations and categorization nodes.*

```json
{
  "name": "budgets",
  "type": "base",
  "schema": [
    { "name": "user", "type": "relation", "required": true, "options": { "collectionId": "users" } },
    { "name": "name", "type": "text", "required": true },
    { "name": "parent", "type": "relation", "required": false, "options": { "collectionId": "budgets" } }
  ]
}
```
**API Rules:**
- List/View/Create/Update/Delete Rules: `@request.auth.id != "" && user = @request.auth.id`

---

#### D. Collection: `transactions`
*Atomic double-entry ledger entries.*

```json
{
  "name": "transactions",
  "type": "base",
  "schema": [
    { "name": "user", "type": "relation", "required": true, "options": { "collectionId": "users" } },
    { "name": "transaction_date", "type": "date", "required": true },
    { "name": "amount", "type": "number", "required": true, "options": { "min": 0.01 } },
    { "name": "source_location", "type": "relation", "required": true, "options": { "collectionId": "locations" } },
    { "name": "source_budget", "type": "relation", "required": true, "options": { "collectionId": "budgets" } },
    { "name": "destination_location", "type": "relation", "required": true, "options": { "collectionId": "locations" } },
    { "name": "destination_budget", "type": "relation", "required": true, "options": { "collectionId": "budgets" } },
    { "name": "description", "type": "text", "required": false }
  ]
}
```
**API Rules:**
- List/View/Create/Update/Delete Rules: `@request.auth.id != "" && user = @request.auth.id`

---

## 3. FastAPI Service Specification

### Folder Structure
```text
backend/
├── app/
│   ├── core/
│   │   ├── config.py         # App configuration & env variables
│   │   └── pb_client.py      # PocketBase client SDK wrapper
│   ├── models/
│   │   ├── domain.py         # Domain models
│   │   └── schemas.py        # Pydantic v2 schemas
│   ├── routers/
│   │   ├── auth.py           # Auth proxies
│   │   ├── locations.py      # Location CRUD
│   │   ├── budgets.py        # Budget CRUD
│   │   ├── transactions.py   # Transaction CRUD & ledger validation
│   │   └── analytics.py      # Dynamic calculations (Balances, Cashflows)
│   ├── services/
│   │   ├── calculation.py    # Ledger aggregation services
│   │   └── pb_service.py     # PocketBase query abstractions
│   └── main.py               # FastAPI entry point
├── Dockerfile
└── requirements.txt
```

### Core Business Logic: Balance Aggregation (`services/calculation.py`)
```python
from decimal import Decimal
from typing import Dict, List, Any

def compute_location_balances(transactions: List[Dict[str, Any]]) -> Dict[str, Decimal]:
    """
    Computes net real-time balance for each location based on double-entry transactions.
    - Money arriving at destination_location increases balance.
    - Money leaving source_location decreases balance.
    """
    balances: Dict[str, Decimal] = {}

    for tx in transactions:
        amount = Decimal(str(tx["amount"]))
        src_loc = tx["source_location"]
        dst_loc = tx["destination_location"]

        balances[src_loc] = balances.get(src_loc, Decimal("0.00")) - amount
        balances[dst_loc] = balances.get(dst_loc, Decimal("0.00")) + amount

    return balances
```

---

## 4. Next.js Frontend Specification

### Folder Structure
```text
frontend/
├── src/
│   ├── app/
│   │   ├── (auth)/
│   │   │   └── login/page.tsx
│   │   ├── (dashboard)/
│   │   │   ├── layout.tsx
│   │   │   ├── page.tsx            # Analytics Overview
│   │   │   ├── transactions/
│   │   │   ├── locations/
│   │   │   └── budgets/
│   │   └── layout.tsx
│   ├── components/
│   │   ├── ui/                     # Reusable design tokens/buttons
│   │   ├── forms/                  # Transaction entry modal form
│   │   └── charts/                 # Analytics display
│   ├── lib/
│   │   ├── api.ts                  # Axios or Fetch client pointing to FastAPI
│   │   └── types.ts                # TypeScript interface definitions
│   └── hooks/
│       └── useAuth.ts
├── Dockerfile
└── package.json
```

---

## 5. Deployment Orchestration (`docker-compose.yml`)

```yaml
version: '3.8'

services:
  pocketbase:
    image: ghcr.io/muchoke/pocketbase:latest
    container_name: pb_finance_db
    restart: unless-stopped
    command:
      - /pb/pocketbase
      - serve
      - --http=0.0.0.0:8090
    ports:
      - "8090:8090"
    volumes:
      - pb_data:/pb/pb_data
    healthcheck:
      test: ["CMD", "curl", "-f", "http://localhost:8090/api/health"]
      interval: 10s
      timeout: 5s
      retries: 3

  fastapi:
    build:
      context: ./backend
      dockerfile: Dockerfile
    container_name: pb_finance_api
    restart: unless-stopped
    ports:
      - "8000:8000"
    environment:
      - POCKETBASE_URL=http://pocketbase:8090
      - ENVIRONMENT=production
    depends_on:
      pocketbase:
        condition: service_healthy

  nextjs:
    build:
      context: ./frontend
      dockerfile: Dockerfile
    container_name: pb_finance_ui
    restart: unless-stopped
    ports:
      - "3000:3000"
    environment:
      - NEXT_PUBLIC_API_URL=http://localhost:8000/api/v1
    depends_on:
      - fastapi

volumes:
  pb_data:
```

---

## 6. Development Workflow & Implementation Steps

1. **Step 1: Container Infrastructure**
   - Initialize repository with Docker Compose.
   - Start PocketBase container and define collections (`locations`, `budgets`, `transactions`) in Admin UI or via migration script.
2. **Step 2: Core FastAPI Gateway**
   - Implement authentication forwarding and JWT pass-through.
   - Create Pydantic CRUD models for locations, budgets, and transactions.
   - Implement `/analytics/balances` computing engine.
3. **Step 3: Front-End UI Layer**
   - Setup Next.js with TypeScript and Tailwind CSS.
   - Implement transaction creation modal requiring all 4 nodes (`src_loc`, `src_budg`, `dst_loc`, `dst_budg`).
   - Connect dashboard view to FastAPI analytics endpoints.