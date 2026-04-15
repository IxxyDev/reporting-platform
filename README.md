# Report Platform (prototype)

Async report platform: two demo reports — Sales Summary (internal
Postgres → XLSX + PDF) and FX Rates (external API → XLSX) — sharing a
pluggable registry, formatter, and worker pipeline. Built as a
demonstration of architectural patterns; see `ARCHITECTURE.md` for the
thinking behind the design.

## Prerequisites
- Docker + Docker Compose
- (Dev only) Node 20+

## Quick start

```
docker compose up --build
```

- Web: http://localhost:5173
- API: http://localhost:4000 (Swagger UI at /docs, spec at /openapi.json)
- MinIO console: http://localhost:9001  (`minio` / `minio12345`)
- Postgres: localhost:5432  (`report` / `report` / `report`)

Open the web UI, pick a report, run it, watch the status update, and
download the file.

## Adding a new report

See `ARCHITECTURE.md` §2.

## Running tests

```
# API unit tests (no infra required)
cd apps/api && npm test

# Web unit tests
cd apps/web && npx vitest run

# API integration test (requires docker compose up)
cd /Users/mbpro/dev/report-platform && docker compose up -d --build
cd apps/api && npm run test:integration
```

## Development outside compose

```
# Start infra only
docker compose up -d postgres redis minio minio-init

# In separate shells:
cd apps/api && cp .env.example .env
# (edit .env so host points at localhost, not the compose service name)
cd apps/api && npm run dev        # API on :4000
cd apps/api && npm run dev:worker # worker
cd apps/web && npm run dev        # Vite on :5173
```

## Project layout

```
apps/
  api/   — Fastify backend (API + worker share one image)
  web/   — React SPA (Vite + Tailwind v4 + TanStack Query)
infra/postgres/init.sql — DB schema + seed (products, orders, runs)
docker-compose.yml
ARCHITECTURE.md — design decisions, add-a-report guide, stubs, prod plan
docs/superpowers/
  specs/ — design spec (pre-implementation)
  plans/ — implementation plan (task-by-task)
```

## Licensing

All direct dependencies use permissive licenses (MIT / Apache-2.0 /
BSD-3). MinIO is AGPL-3.0 — replace with a different S3 backend
before shipping if that's a concern for your deployment.
