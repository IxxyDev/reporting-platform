# Report Platform — Design Spec

**Date:** 2026-04-15
**Status:** Draft, pending spec review
**Epic:** `report-platform-rad`

---

## 1. Context and goal

We are building a prototype of an internal report platform. The business
requirement that shapes every architectural decision is stated in the
assignment: **from idea to a report running in production in a single
working day.** Reports will be authored by different engineers across the
team, data will come from different kinds of sources (internal DBs, external
APIs, files), and while XLSX is the dominant output today, PDF with
infographics is already requested and more formats will follow.

The prototype is not the product. Its job is to make the *shape* of the
system obvious:

- What is the primitive a developer writes to ship a new report?
- Where do sources, formats, and transports plug in?
- Where are the boundaries, and what is left to infrastructure?

Everything else — scale, auth, multi-tenancy, retries-done-right — belongs
to production, is intentionally stubbed here, and is discussed explicitly in
`ARCHITECTURE.md`.

## 2. Non-goals (this prototype)

- Not a market product; not aiming for production hardening.
- No real auth / multi-tenancy. A single anonymous user is assumed; the
  seams for adding them are documented.
- No horizontal scaling concerns. Single-replica API, single-replica worker.
- No i18n on the UI.
- No migration story for existing report code — greenfield.

## 3. Scope summary

Two reports, end-to-end:

| # | Name              | Source                    | Formats       |
|---|-------------------|---------------------------|---------------|
| 1 | Sales Summary     | Internal Postgres (seeded)| XLSX, PDF     |
| 2 | FX Rates          | External API (frankfurter)| XLSX          |

One runnable backend, one SPA frontend, one `docker-compose up`.

## 4. Architecture overview

```
┌──────────────┐        ┌────────────────────────────────────────┐
│   Web (SPA)  │        │                 API (Fastify)          │
│  React+Vite  │  HTTP  │   POST /reports/:id/runs               │
│  TanStack Q  │ ─────▶ │   GET  /reports                        │
│  Tailwind+   │        │   GET  /runs  /runs/:id  /runs/:id/file│
│  shadcn      │ ◀───── │                                        │
└──────────────┘  JSON  │   OpenAPI (from Zod) │  Report Registry│
                        └──────┬─────────────────────────┬───────┘
                               │                         │ reads
                               ▼ enqueues                ▼
                        ┌───────────────┐        ┌──────────────┐
                        │   Redis       │        │  Postgres    │
                        │  (BullMQ)     │        │  runs, jobs  │
                        └──────┬────────┘        └──────────────┘
                               │ consumes
                               ▼
                        ┌───────────────┐
                        │  Worker       │  ── executes ReportDefinition
                        │  (Node proc)  │     1) resolve data source
                        │               │     2) run transform
                        │               │     3) format (XLSX/PDF)
                        │               │     4) upload artifact
                        └──────┬────────┘        ┌──────────────┐
                               │ PUT object      │   MinIO      │
                               └────────────────▶│  (S3 API)    │
                                                 └──────────────┘
```

Two process types: `api` and `worker`. They share the same codebase and
image; entry is chosen by command (`npm run start:api` vs
`npm run start:worker`). This keeps domain code in one module graph and
avoids duplicating report definitions.

### Why split API and worker processes

Report generation is CPU-bound (xlsx/pdf encoding) and I/O-bound
(source fetch). Running it inline on the API event loop would block
request handling under any real load. Splitting now costs nothing (both
point at the same registry) and makes the prod deployment story trivial:
scale them independently.

## 5. Component breakdown

### 5.1 API (`apps/api`)

Fastify + `@fastify/type-provider-zod`. Responsibilities:

- Expose the HTTP contract.
- Validate request bodies and params against Zod schemas *authored
  inside the report definitions* — no hand-maintained DTOs.
- Generate OpenAPI from the same Zod schemas (`@fastify/swagger` +
  `zod-to-json-schema`).
- Enqueue BullMQ jobs, read job/run status, stream artifacts.

API does not import XLSX or PDF libraries. It only knows about reports as
metadata and about runs as DB rows.

### 5.2 Worker (`apps/api`, second entrypoint)

BullMQ consumer. Responsibilities:

- Pick up a job.
- Resolve the `ReportDefinition` from the registry.
- Invoke `definition.execute({ params, ctx })` — which returns rows.
- Pick the formatter matching the requested format.
- Encode, upload to MinIO under a content-addressed key, update the run
  row with `status=succeeded`, `artifactKey`, `size`, `mime`.
- On failure: `status=failed`, `error`, truncated stack.
- Progress reporting: `ctx.progress(0..100)` → BullMQ → run row.

### 5.3 Report registry (`apps/api/src/reports`)

A plain TypeScript module that imports every `*.report.ts` in
`apps/api/src/reports/definitions/` and exposes:

```ts
registry.list(): ReportDefinitionMeta[]
registry.get(id: string): ReportDefinition | undefined
```

New report = one new file in `definitions/`. The module barrel collects
them at build time. No code elsewhere changes.

### 5.4 Frontend (`apps/web`)

React 19 + Vite + TypeScript + TanStack Query + Tailwind + shadcn/ui
primitives. Pages:

- `/reports` — catalog of available reports (title, description, formats).
- `/reports/:id` — report detail + "Run" form generated from the report's
  Zod schema.
- `/runs` — history table: id, report, status, started, duration, format,
  download link.
- `/runs/:id` — single run view with live status, params snapshot,
  progress bar, error detail if failed.

Type safety: `openapi-typescript` generates `web/src/api-types.ts` from
`/openapi.json` at build. No hand-written API types.

### 5.5 Infrastructure (`docker-compose.yml`)

Services:

- `postgres` — runs + reports metadata + the seeded `orders` table
  (source for Sales Summary).
- `redis` — BullMQ broker.
- `minio` — S3-compatible artifact store.
- `minio-init` — one-shot sidecar creating the `reports` bucket.
- `api` — Fastify.
- `worker` — BullMQ consumer.
- `web` — Vite dev server (prototype) or nginx static (prod-ish). We
  pick dev server for faster iteration.

One `docker-compose up --build` starts everything; health checks gate
startup order.

## 6. Core interfaces

These are the central artifacts. Everything else in the system is a
consumer or producer of these contracts.

### 6.1 `ReportDefinition<P>`

```ts
export type ReportFormat = "xlsx" | "pdf";

export interface ReportDefinitionMeta {
  id: string;                 // stable slug, e.g. "sales-summary"
  title: string;              // human title
  description: string;        // short marketing-ish line
  formats: ReportFormat[];    // which output formats this report supports
  paramsJsonSchema: object;   // for UI form generation (from zod)
}

export interface ReportRunContext {
  runId: string;
  logger: Logger;             // pino child logger
  progress(pct: number): void;
  signal: AbortSignal;
}

export interface ReportDefinition<P = unknown> extends ReportDefinitionMeta {
  paramsSchema: z.ZodType<P>;
  execute(input: {
    params: P;
    ctx: ReportRunContext;
  }): Promise<ReportRows>;
}

// Uniform row representation; formatters consume this.
export interface ReportRows {
  columns: Array<{
    key: string;
    label: string;
    type: "string" | "number" | "date" | "currency";
    currency?: string;
  }>;
  rows: Array<Record<string, string | number | Date | null>>;
  // Optional visualization hints (used by PDF formatter).
  charts?: Array<
    | { kind: "bar"; title: string; xKey: string; yKey: string }
    | { kind: "line"; title: string; xKey: string; yKey: string }
  >;
  // Metadata shown in xlsx header / pdf cover.
  meta?: { title: string; generatedAt: Date; filters: Record<string, unknown> };
}
```

Discussion:

- `ReportRows` is a **narrow, format-agnostic representation**. It is the
  seam between report authors and format authors. A report author never
  touches ExcelJS or pdfkit; a formatter author never touches SQL.
- `charts` is advisory; the XLSX formatter ignores it, the PDF formatter
  honors it. A report that declares `formats: ["xlsx"]` isn't required to
  emit charts; a report that declares `["xlsx", "pdf"]` can — the PDF
  formatter falls back to a table-only render if charts are absent.
- `paramsSchema` is the single source of truth: used for request
  validation, for OpenAPI, and for UI form generation.
- **Formatters own serialization of cell values.** `ReportRows.rows`
  carries native JS types (`Date`, `number`, `null`). Report authors
  never pre-stringify. The XLSX formatter maps `Date → Excel date
  cell`, `currency → number cell with a format code`, etc. This keeps
  the report author's code SQL-shaped and the formatter's code
  format-shaped.

### 6.2 Data sources

Not a runtime registry — a plain factory of client objects injected into
the report context. Report authors import what they need:

```ts
// apps/api/src/sources/postgres.ts
export const orders = () => db.query.orders; // drizzle query builder

// apps/api/src/sources/fx.ts
export const frankfurter = fetchJson("https://api.frankfurter.app", { cache: 60_000 });
```

Each source module is responsible for its own config, timeouts, and
retries. Keeping this at the module level — rather than building a
`DataSource` abstraction — avoids premature generalization. Any two
sources we actually have today share nothing in common except the word
"source"; abstraction can be extracted when a third source forces it.

> **Defense note:** this is a deliberate non-abstraction, not an
> oversight. The Rule of Three applies — two instances aren't enough
> signal to choose the right seam. The signpost for when to introduce
> a `DataSource` trait (common retry/timeout semantics, shared caching,
> observability) is noted in `ARCHITECTURE.md`.

### 6.3 Formatters

```ts
export interface Formatter {
  format: ReportFormat;
  mime: string;
  extension: string;
  encode(rows: ReportRows): Promise<Buffer | Readable>;
}
```

Registered at module init. Worker picks by requested format.

## 7. Data flow

### 7.1 Submit a run

1. `POST /reports/:id/runs` with `{ params, format }`.
2. API loads `ReportDefinition` from registry. 404 if unknown.
3. API validates `params` against `definition.paramsSchema`. 422 on fail.
4. API checks that `format ∈ definition.formats`. 422 on fail.
5. API computes an **idempotency key**:
   `sha256(reportId | format | canonical(params))`.
   If a run exists in the last 5 minutes with the same key and status in
   `{pending, running, succeeded}`, the API returns **HTTP 200** with
   that existing `runId`. Otherwise it creates a new row, enqueues the
   job, and returns **HTTP 202** with the new `runId`.

### 7.2 Execute

1. Worker picks job, updates run row `status=running, startedAt=now`.
2. Constructs `ReportRunContext`, calls `definition.execute`.
3. On success, resolves formatter, encodes, uploads to MinIO as
   `runs/<runId>/<reportId>.<ext>`, sets `status=succeeded, artifactKey,
   size, mime, finishedAt`.
4. On thrown: `status=failed, error`.

### 7.3 Download

`GET /runs/:id/file` looks up the row, streams a short-lived presigned
URL redirect (302) to MinIO. Using presigned URLs (rather than proxying)
keeps the API out of the data path and is honest about how the prod
system should work.

### 7.4 Status polling

`GET /runs/:id` returns `{ status, progress, startedAt, finishedAt,
error, artifactKey }`. Frontend uses TanStack Query with
`refetchInterval: 1500` while `status ∈ {pending, running}`, stops on
terminal states. **Polling, not SSE** — see decision log.

## 8. API surface

All schemas Zod, all routes typed via `@fastify/type-provider-zod`.

```
GET  /reports                            → [ReportDefinitionMeta]
GET  /reports/:id                        → ReportDefinitionMeta
POST /reports/:id/runs                   → { runId }      202
GET  /runs                               → [RunSummary]   (filter by reportId, status, limit)
GET  /runs/:id                           → RunDetail
GET  /runs/:id/file                      → 302 → MinIO presigned URL
GET  /openapi.json                       → OpenAPI 3.1
GET  /docs                               → Swagger UI
GET  /healthz                            → { api, db, redis, s3 }
```

`RunSummary` / `RunDetail` are defined in `apps/api/src/contracts/`
(Zod) and flow through to OpenAPI → generated TS on the web side.

## 9. Database schema (Postgres, Drizzle)

```
runs (
  id                uuid primary key,
  report_id         text not null,
  format            text not null,
  status            text not null,     -- pending|running|succeeded|failed|cancelled
  params            jsonb not null,
  idempotency_key   text not null,
  progress          int  default 0,
  started_at        timestamptz,
  finished_at       timestamptz,
  error             text,
  artifact_key      text,
  artifact_size     bigint,
  artifact_mime     text,
  created_at        timestamptz default now()
)
create index runs_report_status on runs(report_id, status);
create index runs_idempotency on runs(idempotency_key, created_at desc);
```

Source tables for the Sales Summary report (seeded at container start):

```
products   (id, name, category, price_cents, currency)
orders     (id, created_at, product_id, quantity, customer_region)
```

No migrations framework for the prototype — one `init.sql` mounted into
the Postgres container. A real deployment uses
[drizzle-kit](https://orm.drizzle.team/kit-docs/overview) migrations;
the `ARCHITECTURE.md` decision log notes why we skipped it here.

## 10. Frontend UI details

### 10.1 Zod-driven form generation

Each report's `paramsJsonSchema` is exposed over the API. The frontend
ships a small **in-house renderer** (~150 lines) that walks the JSON
Schema and emits shadcn inputs. We reject `@rjsf/core` for this
prototype: it pulls in ~60KB gz and opinionated styling that fights
Tailwind, and our schemas use a narrow subset (object of primitives,
enums, arrays of enums, date strings). The renderer handles exactly
that subset and fails loudly on anything outside it — the tradeoff
calibrated by the assignment's "think broad, implement narrow".
Submitting POSTs to `/reports/:id/runs`. This is the single biggest
leverage point: adding a report requires zero frontend work.

### 10.2 Live status

The run detail page uses TanStack Query's `refetchInterval` to poll
every 1.5s while the run is non-terminal. Progress is shown as a
`shadcn` Progress bar. On terminal success: a prominent "Download"
button. On failure: the error message in a destructive-tinted card.

### 10.3 Design polish

Minimal palette (neutral zincs + single accent), shadcn primitives,
skeleton loaders for list pages, toast on run creation, keyboard focus
rings preserved, route-level code splitting. Dark mode is **not**
included — token-level theming is there via Tailwind so it could be
added, but doing it right requires design choices we haven't made.

## 11. Adding a new report

This is the walkthrough that goes into `ARCHITECTURE.md` verbatim.

1. Create `apps/api/src/reports/definitions/<slug>.report.ts`.
2. Define the Zod params schema and the `execute` function.
3. Declare supported formats.
4. Export as default.
5. Restart the API (the barrel re-collects via a Vite glob import).
6. The report appears in `/reports` on the UI. The param form is
   rendered automatically from the schema.

Example template:

```ts
// apps/api/src/reports/definitions/active-users.report.ts
import { z } from "zod";
import { defineReport } from "../registry";
import { db } from "../../db";

const Params = z.object({
  from: z.iso.date(),
  to:   z.iso.date(),
});

export default defineReport({
  id:          "active-users",
  title:       "Active users by day",
  description: "Daily active users over a date range.",
  formats:     ["xlsx"],
  paramsSchema: Params,
  async execute({ params, ctx }) {
    ctx.progress(10);
    const rows = await db.query.activeUsersByDay(params);
    ctx.progress(80);
    return {
      columns: [
        { key: "day",   label: "Day",   type: "date" },
        { key: "users", label: "Users", type: "number" },
      ],
      rows,
      meta: { title: "Active users", generatedAt: new Date(), filters: params },
    };
  },
});
```

## 12. Testing approach

- **Unit, TDD**: `reports/registry.test.ts` — load, get, list, uniqueness
  invariant. Written first; the registry implementation grows only as
  needed to satisfy the tests.
- **Unit**: `formatters/xlsx.test.ts` — encode a canned `ReportRows`,
  assert sheet structure via `exceljs` read. Smoke-level.
- **Integration**: `tests/integration/run-sales-summary.test.ts` — uses
  the running `docker-compose` stack (the tests assume `docker-compose
  up -d` was run). POSTs a run, polls to success, downloads, asserts
  XLSX has N rows matching the seeded query. Testcontainers would be
  more hermetic but costs ~30s per suite invocation and duplicates the
  compose wiring; for a prototype with one integration test, reusing
  compose is the right trade.
- **Frontend**: none for the prototype; captured in out-of-scope with
  rationale.

Why this and not more: we want the tests that would *actually catch
regressions in the contracts we care about*. The registry invariants
and the end-to-end happy path are those contracts. Adding component
tests on the frontend buys little for a prototype whose UI is shallow.

## 13. Decisions and alternatives

These are written in long-form in `ARCHITECTURE.md`. Summary here so
reviewers can challenge them:

| Decision                              | Alternatives considered                 | Reason |
|---------------------------------------|-----------------------------------------|--------|
| Fastify                               | NestJS, Express, Hono                   | Smaller surface, zod-native type provider, fastest path to OpenAPI from shared schemas. Nest's DI/modules don't pay off at this scale. |
| BullMQ + Redis                        | pg-boss (Postgres-backed), RabbitMQ, Kafka | BullMQ is the de-facto Node job queue; progress/retry/backoff are first-class. Redis is already useful for caching source responses. Kafka/Rabbit overweight for 1 report type. |
| MinIO                                 | Local volume on container               | Artifacts must live outside the container lifecycle; MinIO lets the prototype behave like prod (S3) with zero cloud setup. |
| Drizzle                               | Prisma, Kysely, raw pg                  | Type-safe SQL without a codegen build step; no schema drift from models; trivially inspectable SQL. |
| Polling for status                    | SSE, WebSockets                         | One request per 1.5s is cheap, survives reverse proxies, trivial to explain. SSE is a 30-minute add if needed; docs note the seam. |
| Zod → JSON Schema → auto-form         | Hand-written forms per report           | Directly serves the "report-a-day" goal: new report = zero frontend work. Trade-off: custom UX per report is harder; acceptable for prototype. |
| `ReportRows` common shape             | Per-formatter native APIs               | Formatters must swap freely. Coupling report authors to ExcelJS would lock in XLSX. Format-specific hints (`charts`) are advisory. |
| API + worker share code, separate procs | Single process; separate package     | Domain code is one registry; the split is operational, not architectural. Scales independently when needed. |
| No auth in prototype                  | JWT stub                                | A fake auth header is a lie that invites confusion. Document the seam, don't fake it. |
| No migrations framework               | Drizzle-kit                             | `init.sql` is honest for a prototype; adding drizzle-kit is mechanical and documented. |

## 14. Out of scope (intentional stubs)

Each of these is either a documented seam or a short `// TODO(prod):`
comment at the right module. The goal: the reviewer should be able to
find *where each of these would go* in under 30 seconds.

- **Auth / multi-tenancy.** API has a `userId` concept but it's always
  `"anonymous"`. Hook point: `apps/api/src/auth/` (stub module).
- **Retry policy.** BullMQ retry settings are conservative defaults
  with a comment explaining what tuning would require (idempotency on
  external calls, backoff shapes).
- **Webhook notifications** on run completion. Interface sketched in
  `apps/api/src/runs/notifier.ts` with no-op implementation.
- **Result caching** for identical params (beyond the 5-min
  idempotency window). Discussed in the decision doc.
- **Artifact retention.** MinIO keeps everything forever in the
  prototype; lifecycle rules are a one-liner in production.
- **Observability.** `pino` logs are structured and shipped to stdout,
  nothing more. Hook points noted for OTLP/Prom.
- **Frontend tests and accessibility audit.** Keyboard and contrast
  done by eye; axe-core pass is a TODO.
- **Rate limiting** on the public API. Hook point noted.
- **Run cancellation.** Wire exists (`AbortSignal`) but the API/UI
  don't surface it; documented.

## 15. Production additions (would-add)

- Real auth (OIDC) + per-tenant isolation + row-level scopes on
  runs/artifacts.
- Migrations with `drizzle-kit` and a deploy gate.
- Metrics (`prom-client`) + traces (OpenTelemetry) + a Grafana board.
- Scheduled/recurring reports (cron-triggered runs).
- Report parameter **presets** (saved-query style).
- Large-report streaming formatters (current code buffers rows in
  memory; fine up to ~500k rows).
- A second worker replica pattern + concurrency knobs per queue.
- Run cancellation in the UI, with `AbortSignal` already threaded.
- Result caching keyed on `(reportId, canonical params)` with TTL per
  report.

## 16. Open questions (for spec review)

- Do we want reports authored outside `apps/api`? (Plugin / workspace
  model.) *Assumed no for the prototype — all reports in-tree.*
- Is a minimal role-based surface acceptable on day one of production,
  or should we model it in the prototype? *Assumed out of scope.*
- Should the frontend and backend share Zod schemas directly via a
  workspace, or go through OpenAPI generation? *Chose OpenAPI: two
  independent packages, no shared-code build graph; the generated
  types are the single source of truth on the client.*
