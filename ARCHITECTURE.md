# Architecture

This document explains the shape of the system, the decisions behind it,
and the places where it stops. It is written for someone reviewing the
prototype before a design interview: every non-trivial choice should be
defensible from this document alone.

The assignment's core business constraint — *from idea to a report in
production in one working day* — shaped every decision. The central
question we kept asking was "what does an engineer need to write to ship
a new report?" and the answer is: **one file in
`apps/api/src/reports/definitions/` and one line in
`apps/api/src/reports/bootstrap.ts`.** Nothing else. The frontend doesn't
change. The contract layer doesn't change. The pipeline doesn't change.

Everything below is in service of that single claim.

---

## 1. Components and data flow

Two Node processes (`api`, `worker`) share one image and one module
graph — same codebase, different entrypoints. They communicate via
BullMQ over Redis. Metadata lives in Postgres. Encoded artifacts live
in MinIO (S3-compatible) and the API serves them via short-lived
presigned URLs.

```
  ┌────────────────┐          ┌──────────────────────────────────┐
  │  Web (SPA)     │  HTTP    │             API (Fastify)        │
  │  React + Vite  │ ───────▶ │  POST /reports/:id/runs          │
  │  TanStack      │          │  GET  /reports /reports/:id      │
  │  Query         │ ◀──────  │  GET  /runs /runs/:id            │
  │  Tailwind v4   │   JSON   │  GET  /runs/:id/file  (302 →)    │
  │  shadcn        │          │                                  │
  └────────────────┘          │  OpenAPI from Zod │  Registry    │
                              └─────────┬───────────────────┬────┘
                                        │ enqueue          │ reads defs
                                        ▼                  ▼
                              ┌───────────────┐    ┌──────────────┐
                              │   Redis       │    │  Postgres    │
                              │   (BullMQ)    │    │  runs + data │
                              └──────┬────────┘    └──────────────┘
                                     │ consumes
                                     ▼
                              ┌───────────────┐
                              │  Worker       │ ─── executes pipeline:
                              │  (Node)       │     1. resolve data source
                              │               │     2. call definition.execute
                              │               │     3. pick formatter
                              │               │     4. encode → Buffer
                              │               │     5. upload artifact
                              └──────┬────────┘     6. update run row
                                     │ PUT object   ┌──────────────┐
                                     └─────────────▶│   MinIO      │
                                                    │  (S3 API)    │
                                                    └──────────────┘
```

### End-to-end walkthrough (one run)

1. User opens `/reports/sales-summary`. The frontend fetches the
   report's JSON Schema (derived from the Zod schema on the server)
   and renders a form automatically (`SchemaForm.tsx`).
2. User submits. Frontend `POST /reports/sales-summary/runs` with
   `{ params, format }`.
3. API validates `params` against the report's Zod schema, checks the
   format is supported, computes an **idempotency key** from
   `sha256({reportId, format, canonical(params)})`. If a non-failed
   run with the same key exists in the last 5 minutes, returns that
   run's id (200). Otherwise inserts a new row and enqueues a BullMQ
   job (202).
4. Worker picks up the job, marks run `running`, builds a
   `ReportRunContext` with a logger, progress callback, and
   `AbortSignal`, then calls `definition.execute({ params, ctx })`.
5. `execute` returns `ReportRows` — a format-agnostic representation
   of the output (columns, rows with native JS values, optional
   charts, optional meta).
6. The worker picks the formatter by `format` (`xlsx` or `pdf`),
   encodes, uploads to MinIO under `runs/<runId>/<reportId>.<ext>`,
   updates the run row with `status=succeeded`, size, mime, key.
7. Frontend polls `GET /runs/:id` every 1.5s while the run is
   non-terminal. On success it shows a download button.
8. Download hits `GET /runs/:id/file`; the API responds `302` to a
   presigned `GET` on MinIO. The browser follows it directly.

### Process boundaries

`api` and `worker` share code because the registry, formatters, and
sources are all one module graph. They are separate *processes*
because report generation is CPU-bound (xlsx/pdf encoding) and
I/O-bound (source fetches) — running it on the API event loop would
block request handling. Splitting costs nothing (one Dockerfile, two
entrypoints) and makes scaling trivial when needed.

---

## 2. How to add a new report

This is the central dev-facing workflow.

1. Create `apps/api/src/reports/definitions/<slug>.report.ts`.
2. Write a Zod schema for the report's parameters.
3. Implement `execute({ params, ctx })` that returns `ReportRows`.
4. Declare which formats the report supports (`"xlsx" | "pdf"`).
5. Export `defineReport({...})` as the default export.
6. Add one line to `apps/api/src/reports/bootstrap.ts`:
   `registry.register((await import("./definitions/<slug>.report.js")).default as never);` — or the equivalent static import.
7. Restart the API. The report appears automatically on `/reports` in
   the UI; its form is rendered from the JSON Schema derived from the
   Zod schema. **No frontend change required.**

Template:

```ts
// apps/api/src/reports/definitions/active-users.report.ts
import { z } from "zod";
import { defineReport } from "../registry.js";
import { activeUsersByDay } from "../../sources/analytics.js";

const Params = z.object({
  from: z.string().date(),
  to:   z.string().date(),
});

export default defineReport({
  id:          "active-users",
  title:       "Active users by day",
  description: "Daily active users over a date range.",
  formats:     ["xlsx"],
  paramsSchema: Params,
  async execute({ params, ctx }) {
    ctx.progress(10);
    const rows = await activeUsersByDay(params);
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

What this buys us:

- **Auto-form on frontend.** `paramsJsonSchema` is computed by
  `defineReport` (via `zod-to-json-schema`) and served over the API.
  The frontend has a small in-house renderer (~180 lines,
  `apps/web/src/components/SchemaForm.tsx`) that walks the schema and
  emits native inputs. No new frontend code per report.
- **End-to-end types.** The same Zod schema validates requests on the
  API side (via `@fastify/type-provider-zod`), feeds OpenAPI (served
  at `/openapi.json`), and produces the TypeScript client types
  consumed by the web app (`apps/web/src/api/types.ts` is generated
  by `openapi-typescript`).
- **Formatter neutrality.** Report authors never import ExcelJS or
  pdfkit. They produce `ReportRows`; formatters consume it. Adding a
  format (CSV, HTML email) is one new module.

---

## 3. Core contracts

These are the files to open in a design discussion.

### `apps/api/src/reports/types.ts`

The central types. In order of importance:

- `ReportDefinition<P>` — what an author writes. `id`, `title`,
  `description`, `formats`, `paramsSchema`, `execute`.
- `ReportRows` — format-agnostic output: `columns[]`, `rows[]`,
  optional `charts[]`, optional `meta`. Rows carry native JS types
  (`Date`, `number`, `null`) — formatters own cell-value
  serialization.
- `ReportRunContext` — what the worker injects into `execute`:
  `runId`, `logger` (pino child), `progress(pct)`, `signal`.
- `paramsSchema` is typed as `z.ZodType<P, z.ZodTypeDef, unknown>` —
  the input side is intentionally `unknown` so that schemas using
  `.default()` or `.transform()` (where Zod's input and output types
  diverge) don't force report authors to cast. See the commit
  `refactor(api): widen paramsSchema input to unknown`.

### `apps/api/src/reports/registry.ts`

A Map + registration order. `defineReport({...})` computes
`paramsJsonSchema` upfront so routes don't pay that cost at request
time. `Registry.list()` returns metadata-only (strips
`paramsSchema` + `execute`); `Registry.get()` returns the full
definition for the worker.

### `apps/api/src/formatters/types.ts` + `index.ts`

`Formatter = { format, mime, extension, encode(rows) }`. Registered
at module load via `register.ts`. Worker resolves by format at
execution time.

### Data sources (`apps/api/src/sources/`)

**Deliberately not an abstraction.** Two sources today: `orders.ts`
(Drizzle queries against Postgres) and `frankfurter.ts` (HTTP with a
60-second in-memory cache). They share nothing operationally except
the word "source." Building a `DataSource` trait with shared
retry/timeout/caching hooks would be premature — we don't know what
those hooks should look like until the third source forces a choice.
The signpost for extracting it is noted in §6.

---

## 4. Key decisions and alternatives

Each decision below is formatted as: **what we chose** — *what we
considered* — *why* — *what would flip the answer*.

### 4.1 Fastify, not NestJS or Express

Considered: NestJS, Express, Hono.

Fastify gives us a first-class `ZodTypeProvider` —
`@fastify/type-provider-zod` turns any route's Zod schemas into
both runtime validation and a correct OpenAPI spec with no manual
DTOs. NestJS's DI/module ceremony doesn't pay off at this scale, and
its OpenAPI story requires decorators that duplicate Zod schemas.
Express is fine but would leave the OpenAPI story entirely manual.

*Flip condition:* a team that already uses Nest and has shared
modules to import from.

### 4.2 BullMQ + Redis, not pg-boss or Kafka

Considered: pg-boss (Postgres-backed queue), RabbitMQ, Kafka.

BullMQ is the de-facto Node job queue with first-class progress,
retry/backoff, and job events. Redis was already going to be useful
for source caching, so it pulls double duty. pg-boss would be
reasonable for a project that wanted to avoid a second dependency
but its job-progress ergonomics are weaker. Kafka / Rabbit would be
absurd for one report-generation workload.

*Flip condition:* multi-consumer fanout (Kafka) or cross-service
workflow orchestration (Temporal).

### 4.3 MinIO, not a mounted volume

Considered: shared volume + static server, local disk + direct
download via API.

Artifacts should outlive container lifecycles and should be
downloaded by the browser directly (no data-plane through the API).
MinIO gives us exactly the S3 API we'd use in prod (AWS S3, GCS via
gateway, Cloudflare R2) with `forcePathStyle: true` for compose
simplicity. The code is portable as-is to any of those.

*Flip condition:* a mandated on-prem stack with no object storage.
Fall back to a local disk module with the same `putArtifact` /
`presignGet` interface.

### 4.4 Split S3 clients for internal writes vs public reads

Inside compose the worker writes to `http://minio:9000` (service
name, internal DNS). The browser needs a URL it can resolve from the
host — `http://localhost:9000`. AWS S3 signatures cover the hostname,
so we cannot just rewrite the URL after signing. We keep two
`S3Client` instances — one for internal writes, one for public
presigns — in `apps/api/src/storage/s3.ts`. This mirrors the
production topology where MinIO/S3 sits behind an internal address
and the public CDN has a different hostname.

### 4.5 Drizzle, not Prisma

Considered: Prisma, Kysely, raw `pg`.

Drizzle is type-safe at compile time, generates no code, and the SQL
it produces is trivially inspectable. Prisma needs a separate codegen
step, maintains its own schema DSL, and its query performance
footprint is higher. Raw `pg` loses type safety for no win.

*Flip condition:* a team with existing Prisma investment.

### 4.6 Polling, not SSE / WebSockets

The frontend polls `GET /runs/:id` every 1.5s while the run is
non-terminal, then stops. It survives every reverse-proxy on earth,
is trivial to reason about, and costs nothing given the short-lived
runs in the prototype. SSE is a 30-minute change if we ever need
sub-second status updates; the hook is `useRun` in
`apps/web/src/api/hooks.ts`.

*Flip condition:* runs routinely exceed a few seconds AND there are
many concurrent viewers.

### 4.7 Zod schema → JSON Schema → auto-rendered form

Considered: hand-written forms per report.

This is the single biggest payoff for the "report-a-day" goal.
Adding a report is a backend-only change. The renderer handles the
narrow subset we actually use: `object` with primitive fields, enums
(→ `<select>`), arrays of enums (→ chip picker), dates
(`format: "date"`), booleans. It fails loudly on anything outside
that.

We rejected `@rjsf/core` (~60KB gzipped with opinionated styling
that fights Tailwind). Our in-house renderer is ~180 lines and has
exactly the capabilities we need. The trade-off is explicit: you
cannot do highly-custom UX per report without writing a dedicated
page.

### 4.8 Explicit report bootstrap, not `import.meta.glob`

Vite has `import.meta.glob` for filesystem-driven registration. Node
ESM does not. We chose not to add a build step to the server just to
collect report definitions. Instead, `bootstrap.ts` imports each
definition explicitly — one file + one line.

This trades discoverability for honesty: the collision surface is
obvious, there's no magic, and the defense answer is simple.

### 4.9 `ReportRows` as the format-agnostic seam

Report authors never touch ExcelJS or pdfkit. Formatters never touch
SQL. The two sides communicate only through `ReportRows`. This means
swapping a formatter out is mechanical. Adding a CSV formatter is
one file with an `encode(rows: ReportRows): Promise<Buffer>` export.

Alternative considered: per-formatter native APIs. Rejected because
coupling authors to a formatter vendor is a large cost for a small
ergonomics win.

### 4.10 No auth in the prototype

A fake `x-user-id` header is a lie that invites confusion. We
document the seam instead (§5). A real deployment plugs in OIDC,
scopes runs by tenant, and enforces it at the route layer via a
Fastify preHandler.

### 4.11 No migrations framework

A prototype with one schema uses `init.sql` mounted into the
Postgres container. Adding `drizzle-kit` is mechanical — we just
don't need it to ship the demo. The schema is committed as SQL so a
reviewer can read it directly (`infra/postgres/init.sql`).

---

## 5. Out of scope (intentional stubs)

Every item here has a "where this would go" pointer so a reviewer
can see the seam.

- **Auth / multi-tenancy.** A Fastify `preHandler` attached in
  `server.ts` would parse an identity and attach it to `req`. Routes
  would filter runs by user/tenant. The hook for per-tenant isolation
  on the query side is `listRuns` in `apps/api/src/runs/read-run.ts`.

- **Retry policy / dead-letter handling.** BullMQ options in
  `apps/api/src/queue/jobs.ts` are conservative (`attempts: 2`,
  exponential backoff). Production would differentiate retriable
  failures (source timeout) from poison pills (param-parsing bugs),
  push the latter to a DLQ, and alert. The handler's try/catch in
  `apps/api/src/runs/execute-run.ts` is the natural split point.

- **Webhook notifications on run completion.** A `runs/notifier.ts`
  module would be called at the end of `executeRun`. The state
  transitions are already centralized there; it's one await.

- **Result caching beyond idempotency.** The 5-minute idempotency
  window in `createRun` is coalescing, not caching. A real cache
  keyed on `(reportId, canonical(params))` with per-report TTL would
  live in front of the pipeline; the lookup point is the same
  function.

- **Artifact lifecycle.** MinIO keeps objects forever in the
  prototype. Production sets a bucket lifecycle rule (e.g. 30 days)
  and we'd expose a "pinned" flag on runs that opts out.

- **Observability.** Logs are structured JSON (pino). Metrics
  (`prom-client`) and traces (OpenTelemetry) would register at
  `server.ts` and `worker.ts`. The `execute-run.ts` pipeline has
  natural span boundaries (resolve source, execute, encode, upload).

- **Rate limiting** on the public API. `@fastify/rate-limit` drops
  into `server.ts` as a preHandler or per-route.

- **Run cancellation UI.** The wire is already there:
  `ReportRunContext.signal` is an `AbortSignal` threaded through to
  the source fetch in `frankfurter.ts`. The UI would `DELETE
  /runs/:id`, and the worker would abort. Left un-wired because the
  UX for a truly cancelable long-running report requires more
  thinking than the prototype needs.

- **Frontend tests beyond `SchemaForm`.** Pages are thin; we'd add
  `@testing-library/react` tests for RunDetailPage polling states
  and error rendering.

- **Accessibility audit.** Visible focus, semantic labels, and
  keyboard nav are in place by eye; an axe-core pass is a TODO.

---

## 6. What we'd add for production

In roughly the order we'd ship them:

1. **Auth + row-level scoping.** OIDC, per-tenant isolation on runs
   and artifact keys.
2. **Migrations.** `drizzle-kit generate && drizzle-kit push` in CI,
   deploy gate that refuses forward if the expected schema doesn't
   match the live DB.
3. **Observability.** `prom-client` metrics (job counts, durations,
   queue depth, formatter sizes), OpenTelemetry traces with the
   execute pipeline as spans. One Grafana dashboard per concern.
4. **Scheduled / recurring reports.** A cron-triggered row that
   enqueues a run with frozen parameters. The pipeline doesn't
   change.
5. **Parameter presets.** Saved-query-style named parameter sets per
   user/team — the sales team's "monthly EU revenue" preset.
6. **Streaming formatters.** Today we buffer the row set in memory;
   fine up to ~500k rows. For larger reports we'd rewrite the XLSX
   formatter on top of a streaming implementation (e.g.
   `exceljs`'s stream writer) and change the `Formatter.encode`
   signature to return a `Readable` that streams directly into
   MinIO.
7. **Result caching.** Keyed on `(reportId, canonical(params))`
   with TTL per report; behind the create-run function.
8. **Cancellation UI.** Surface `DELETE /runs/:id`, wire to a
   BullMQ job abort, `ctx.signal` already threaded.
9. **Second worker replica + concurrency knobs.** Today
   `concurrency: 2` per replica; prod would split queues per report
   or set per-report concurrency.
10. **Notification system.** Slack + email on completion / failure,
    optionally per-user subscriptions.
11. **DataSource abstraction (rule of three).** Once a third source
    appears with concrete shared needs, extract the trait that
    covers retries, timeouts, caching, and observability. The two
    existing modules already pay for themselves without the trait.

---

## 7. Testing philosophy

Applied TDD where real logic lives. Skipped where modules are thin
glue over frameworks.

**Tested (TDD):**
- `apps/api/tests/unit/registry.test.ts` — register, get, list, uniqueness, meta-stripping, order preservation.
- `apps/api/tests/unit/idempotency-key.test.ts` — determinism across param order, sensitivity to reportId/format, nested objects/arrays.
- `apps/api/tests/unit/xlsx-formatter.test.ts` — buffer is valid XLSX, header layout, currency numFmt.
- `apps/api/tests/unit/config.test.ts` — env parsing, rejection of missing vars, coercion.
- `apps/api/tests/unit/pdf-formatter.test.ts` — smoke (valid `%PDF` bytes, non-trivial length). PDF visual correctness is a human-eye check at defense time.
- `apps/web/src/components/SchemaForm.test.tsx` — renders per property type, enums as selects, submits with defaults.

**Integration:**
- `apps/api/tests/integration/run-sales-summary.test.ts` — posts a
  real run against the running compose stack, polls to success,
  downloads, asserts the XLSX loads cleanly and has rows.

**Not tested:**
- Frontend pages beyond SchemaForm (prototype scope).
- Route-level Fastify integration (the Zod schemas on routes make
  this largely structural; the integration test covers the happy
  path).
- PDF visual quality (see above).

We chose this split because the tests that would *actually catch
regressions in the contracts we care about* are the registry
invariants, the idempotency determinism, the formatter output
shape, the schema-to-form rendering, and the full happy path. More
coverage is possible but pays little for a prototype whose UI is
shallow.

---

## 8. Defense appendix — three-minute tour

If you have 3 minutes, open these files in this order and point at
these things:

1. **`apps/api/src/reports/definitions/sales-summary.report.ts`** —
   "this is what an engineer writes to ship a report." Zod schema,
   `execute`, `ReportRows`. ~40 lines.
2. **`apps/api/src/reports/types.ts`** — the central contract.
   `ReportDefinition`, `ReportRows`, `ReportRunContext`. No
   ceremony.
3. **`apps/api/src/reports/registry.ts`** — `defineReport` computes
   the JSON Schema once, at registration. 30 lines.
4. **`apps/web/src/components/SchemaForm.tsx`** — the form is
   generated from that JSON Schema. 180 lines. No frontend work per
   report.
5. **`apps/api/src/runs/create-run.ts`** — the route's logic:
   validate → idempotency window lookup → insert → enqueue. The
   error taxonomy is three named classes.
6. **`apps/api/src/runs/execute-run.ts`** — the worker pipeline. Run
   row state transitions are centralized. Progress is threaded
   through `ctx.progress`.
7. **`docker-compose.yml`** — the whole stack in 120 lines.
   Healthchecks gate startup order; `service_completed_successfully`
   on `minio-init` ensures the bucket exists before the API/worker
   start.

The end of the tour is the live demo: open `/reports` in the
browser, click a report, fill the auto-rendered form, watch the run
progress, download the file.
