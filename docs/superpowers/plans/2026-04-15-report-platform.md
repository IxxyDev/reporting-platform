# Report Platform — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build an async report platform prototype: Fastify API + React SPA, with a pluggable `ReportDefinition` registry, two real reports (internal Postgres + external API), XLSX + PDF formatters, BullMQ job queue, MinIO artifact store, and one-command docker-compose boot.

**Architecture:** Two Node processes (`api`, `worker`) sharing the same codebase and report registry, communicating via BullMQ/Redis. Postgres holds metadata + seeded source data. MinIO stores encoded artifacts, served via presigned URLs. React SPA is decoupled via generated OpenAPI TS types. Zod schemas authored once in each `*.report.ts` drive validation, OpenAPI, and frontend form rendering.

**Tech Stack:** TypeScript, Fastify, Zod, BullMQ, Drizzle, Postgres, Redis, MinIO, pino, ExcelJS, pdfkit, React 19, Vite, TanStack Query, Tailwind v4, shadcn/ui, Vitest.

**Spec:** `docs/superpowers/specs/2026-04-15-report-platform-design.md`

---

## File structure (locked before tasks)

No monorepo tooling. Two independent packages under `apps/`. Root holds infra + docs.

```
report-platform/
├── apps/
│   ├── api/
│   │   ├── src/
│   │   │   ├── config.ts              # env parsing, zod-validated
│   │   │   ├── server.ts              # Fastify entrypoint
│   │   │   ├── worker.ts              # BullMQ worker entrypoint
│   │   │   ├── logger.ts              # pino instance + child factory
│   │   │   ├── db/
│   │   │   │   ├── client.ts          # drizzle + pg Pool
│   │   │   │   └── schema.ts          # runs, products, orders tables
│   │   │   ├── queue/
│   │   │   │   ├── queue.ts           # BullMQ Queue instance
│   │   │   │   └── jobs.ts            # enqueueRunJob(), job payload types
│   │   │   ├── storage/
│   │   │   │   └── s3.ts              # S3 client + presign helper
│   │   │   ├── reports/
│   │   │   │   ├── types.ts           # ReportDefinition, ReportRows, etc.
│   │   │   │   ├── registry.ts        # defineReport(), list(), get()
│   │   │   │   └── definitions/
│   │   │   │       ├── sales-summary.report.ts
│   │   │   │       └── fx-rates.report.ts
│   │   │   ├── sources/
│   │   │   │   ├── orders.ts          # drizzle queries for Sales report
│   │   │   │   └── frankfurter.ts     # HTTP source with in-mem cache
│   │   │   ├── formatters/
│   │   │   │   ├── index.ts           # formatter registry (by format)
│   │   │   │   ├── types.ts           # Formatter interface
│   │   │   │   ├── xlsx.ts            # ExcelJS-based encoder
│   │   │   │   └── pdf.ts             # pdfkit-based encoder
│   │   │   ├── runs/
│   │   │   │   ├── create-run.ts      # idempotency + enqueue logic
│   │   │   │   ├── read-run.ts        # read run/list runs
│   │   │   │   └── execute-run.ts     # worker-side execution pipeline
│   │   │   ├── routes/
│   │   │   │   ├── reports.ts         # /reports, /reports/:id
│   │   │   │   ├── runs.ts            # /runs, /runs/:id, /runs/:id/file
│   │   │   │   └── health.ts          # /healthz
│   │   │   └── openapi.ts             # swagger plugin registration
│   │   ├── tests/
│   │   │   ├── unit/
│   │   │   │   ├── registry.test.ts
│   │   │   │   ├── xlsx-formatter.test.ts
│   │   │   │   └── idempotency-key.test.ts
│   │   │   └── integration/
│   │   │       └── run-sales-summary.test.ts
│   │   ├── Dockerfile
│   │   ├── package.json
│   │   ├── tsconfig.json
│   │   └── vitest.config.ts
│   └── web/
│       ├── src/
│       │   ├── main.tsx
│       │   ├── router.tsx
│       │   ├── App.tsx
│       │   ├── api/
│       │   │   ├── client.ts          # fetch wrapper
│       │   │   ├── hooks.ts           # TanStack Query hooks
│       │   │   └── types.ts           # generated from openapi.json
│       │   ├── components/
│       │   │   ├── ui/                # shadcn primitives
│       │   │   ├── RunStatusBadge.tsx
│       │   │   ├── SchemaForm.tsx     # the ~150-line JSON-Schema renderer
│       │   │   └── Shell.tsx          # app shell / nav
│       │   ├── pages/
│       │   │   ├── ReportsPage.tsx
│       │   │   ├── ReportDetailPage.tsx
│       │   │   ├── RunsPage.tsx
│       │   │   └── RunDetailPage.tsx
│       │   ├── lib/
│       │   │   └── utils.ts           # cn() and friends
│       │   └── styles.css             # tailwind entry
│       ├── Dockerfile
│       ├── index.html
│       ├── package.json
│       ├── tailwind.config.ts
│       ├── tsconfig.json
│       └── vite.config.ts
├── infra/
│   └── postgres/
│       └── init.sql                   # schema + seed for products/orders
├── docker-compose.yml
├── ARCHITECTURE.md
├── README.md
└── docs/
    └── superpowers/
        ├── specs/
        │   └── 2026-04-15-report-platform-design.md
        └── plans/
            └── 2026-04-15-report-platform.md   # this file
```

### Why this layout

- **Responsibility over layer:** `runs/create-run.ts` owns idempotency and enqueue; it's not split across a "service" and "repository" because splitting adds only names, not boundaries. When the logic outgrows one file we split — not before.
- **Report/formatter/source modules co-locate type and implementation** so an author reading `reports/sales-summary.report.ts` touches only `reports/types.ts` and the source module.
- **`tests/` is inside the package**, not a root-level `__tests__`, so changes to API code and its tests live together.

---

## Conventions

- **TypeScript strict mode, ESM**. Imports use explicit `.js` extensions inside `apps/api` (required by Node's ESM resolver). Vite handles the frontend; no `.js` suffix needed there.
- **Vitest** for tests on both sides (`vitest` in api, `vitest` in web).
- **Runner:** `tsx` for dev, `tsc --noEmit` for typecheck. API does not require build in dev; `tsx watch`.
- **One commit per task** using Conventional Commits (`feat:`, `test:`, `chore:`, `docs:`). Each commit message references the spec: `Refs: report-platform-rad`.
- **TDD where there is real logic** (registry, formatters, idempotency, JSON-Schema renderer, one integration happy path). Not for scaffolding, framework config, or trivially-wired modules. This is what the spec intends by "narrow implementation of broad thinking."
- **Ports:** api=4000, web-dev=5173, postgres=5432, redis=6379, minio-api=9000, minio-console=9001.

---

## Ports, env vars, secrets

`apps/api/.env.example` (and compose wires real values):

```
NODE_ENV=development
PORT=4000
LOG_LEVEL=info
DATABASE_URL=postgres://report:report@postgres:5432/report
REDIS_URL=redis://redis:6379
S3_ENDPOINT=http://minio:9000
S3_REGION=us-east-1
S3_BUCKET=reports
S3_ACCESS_KEY=minio
S3_SECRET_KEY=minio12345
S3_FORCE_PATH_STYLE=true
FRANKFURTER_URL=https://api.frankfurter.app
```

`apps/web/.env.example`:

```
VITE_API_URL=http://localhost:4000
```

---

# Phase 0 — Foundation

Phase 0 owns repo skeleton, per-app tooling, and the compose stub. No business logic. No TDD here — these tasks create scaffolding that TDD later depends on.

### Task 0.1: Create README + root `.editorconfig` + `.nvmrc`

**Files:**
- Create: `README.md`, `.editorconfig`, `.nvmrc`

- [ ] **Step 1:** Write a minimal `README.md` with 3 sections: Prerequisites (Docker, Node ≥ 20), Quick start (`docker compose up --build`, open http://localhost:5173, open http://localhost:4000/docs), Development notes (how to run api/web/worker locally outside compose). Keep under 80 lines.

- [ ] **Step 2:** Write `.editorconfig` with LF + 2-space indent (4 for `.md`), final newline, trim trailing whitespace.

- [ ] **Step 3:** Write `.nvmrc` containing `20`.

- [ ] **Step 4:** Commit.

```bash
git add README.md .editorconfig .nvmrc
git commit -m "chore: seed README and editor tooling

Refs: report-platform-rad"
```

---

### Task 0.2: Initialize `apps/api` TypeScript project

**Files:**
- Create: `apps/api/package.json`, `apps/api/tsconfig.json`, `apps/api/vitest.config.ts`, `apps/api/src/server.ts` (hello-world placeholder), `apps/api/.gitignore`, `apps/api/.env.example`

- [ ] **Step 1:** Create `apps/api/package.json`:

```json
{
  "name": "@report-platform/api",
  "version": "0.0.0",
  "private": true,
  "type": "module",
  "scripts": {
    "dev": "tsx watch src/server.ts",
    "dev:worker": "tsx watch src/worker.ts",
    "start": "node --enable-source-maps dist/server.js",
    "start:worker": "node --enable-source-maps dist/worker.js",
    "build": "tsc -p tsconfig.build.json",
    "typecheck": "tsc --noEmit",
    "test": "vitest run",
    "test:watch": "vitest"
  }
}
```

Do not install deps yet — that happens in later tasks that need them. This keeps diffs small and dependency intent clear.

- [ ] **Step 2:** Create `apps/api/tsconfig.json`:

```json
{
  "compilerOptions": {
    "target": "ES2022",
    "module": "NodeNext",
    "moduleResolution": "NodeNext",
    "strict": true,
    "noUncheckedIndexedAccess": true,
    "exactOptionalPropertyTypes": true,
    "esModuleInterop": true,
    "skipLibCheck": true,
    "resolveJsonModule": true,
    "allowImportingTsExtensions": false,
    "noEmit": true,
    "lib": ["ES2022"],
    "types": ["node"]
  },
  "include": ["src", "tests"]
}
```

- [ ] **Step 3:** Create `apps/api/tsconfig.build.json`:

```json
{
  "extends": "./tsconfig.json",
  "compilerOptions": {
    "noEmit": false,
    "outDir": "dist",
    "rootDir": "src"
  },
  "include": ["src"]
}
```

- [ ] **Step 4:** Create `apps/api/vitest.config.ts`:

```ts
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    include: ["tests/**/*.test.ts"],
    testTimeout: 30_000,
    globals: false,
    setupFiles: ["tests/setup.ts"],
  },
});
```

- [ ] **Step 4b:** Create `apps/api/tests/setup.ts` (preloads a valid synthetic env so the lazy `config` singleton can evaluate in unit tests that don't hit real infra):

```ts
process.env.NODE_ENV ??= "test";
process.env.PORT ??= "4000";
process.env.LOG_LEVEL ??= "error";
process.env.DATABASE_URL ??= "postgres://u:p@localhost:5432/d";
process.env.REDIS_URL ??= "redis://localhost:6379";
process.env.S3_ENDPOINT ??= "http://localhost:9000";
process.env.S3_REGION ??= "us-east-1";
process.env.S3_BUCKET ??= "reports";
process.env.S3_ACCESS_KEY ??= "minio";
process.env.S3_SECRET_KEY ??= "minio12345";
process.env.S3_FORCE_PATH_STYLE ??= "true";
process.env.FRANKFURTER_URL ??= "https://api.frankfurter.app";
```

- [ ] **Step 5:** Create `apps/api/src/server.ts` placeholder:

```ts
console.log("api placeholder");
```

- [ ] **Step 6:** Create `apps/api/.env.example` matching the env block above.

- [ ] **Step 6b:** Create `apps/api/.gitignore`:

```
node_modules
dist
.env
.env.*
!.env.example
coverage
```

- [ ] **Step 7:** Install base deps:

```bash
cd apps/api && npm install --save-exact typescript@^5.6.0 tsx@^4.19.0 vitest@^2.1.0 @types/node@^20.16.0
```

- [ ] **Step 8:** Run typecheck to prove the baseline compiles.

```bash
cd apps/api && npm run typecheck
```

Expected: no errors.

- [ ] **Step 9:** Commit.

```bash
git add apps/api/
git commit -m "chore(api): bootstrap TypeScript project

Refs: report-platform-rad"
```

---

### Task 0.3: Initialize `apps/web` with Vite + Tailwind v4 + shadcn primitives

**Files:**
- Create: all of `apps/web/` skeleton from Vite

- [ ] **Step 1:** From the repo root, run Vite scaffold non-interactively:

```bash
cd apps && npm create vite@latest web -- --template react-ts
```

- [ ] **Step 2:** Remove boilerplate assets: delete `apps/web/src/App.css`, replace `apps/web/src/App.tsx` with:

```tsx
export function App() {
  return <div className="p-6 text-zinc-900">Report Platform</div>;
}

export default App;
```

- [ ] **Step 3:** Install Tailwind v4 and required plugins:

```bash
cd apps/web && npm install --save-exact tailwindcss@^4.0.0 @tailwindcss/vite@^4.0.0
```

Configure Tailwind v4 via `vite.config.ts`:

```ts
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwind from "@tailwindcss/vite";

export default defineConfig({
  plugins: [react(), tailwind()],
  server: { port: 5173, host: true },
});
```

Replace `apps/web/src/index.css` with a Tailwind v4 entry:

```css
@import "tailwindcss";
```

- [ ] **Step 4:** Install shadcn utilities (we don't use the shadcn CLI; we hand-create primitives as needed):

```bash
cd apps/web && npm install --save-exact class-variance-authority@^0.7.0 clsx@^2.1.1 tailwind-merge@^2.5.0 lucide-react@^0.460.0
```

Create `apps/web/src/lib/utils.ts`:

```ts
import { type ClassValue, clsx } from "clsx";
import { twMerge } from "tailwind-merge";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}
```

- [ ] **Step 5:** Install routing + data layer:

```bash
cd apps/web && npm install --save-exact react-router@^7.0.0 @tanstack/react-query@^5.59.0
```

- [ ] **Step 6:** Smoke-run the dev server to confirm it boots.

```bash
cd apps/web && npm run dev -- --host --port 5173 &
sleep 3
curl -sS -o /dev/null -w "%{http_code}" http://localhost:5173/
kill %1
```

Expected: `200`.

- [ ] **Step 7:** Commit.

```bash
git add apps/web/ .gitignore
git commit -m "chore(web): bootstrap Vite + Tailwind v4 + TanStack Query

Refs: report-platform-rad"
```

---

### Task 0.4: Minimal docker-compose with Postgres, Redis, MinIO

**Files:**
- Create: `docker-compose.yml`, `infra/postgres/init.sql` (empty placeholder now — real schema in later task)

- [ ] **Step 1:** Create `docker-compose.yml`:

```yaml
services:
  postgres:
    image: postgres:16-alpine
    environment:
      POSTGRES_USER: report
      POSTGRES_PASSWORD: report
      POSTGRES_DB: report
    ports:
      - "5432:5432"
    volumes:
      - pgdata:/var/lib/postgresql/data
      - ./infra/postgres/init.sql:/docker-entrypoint-initdb.d/01-init.sql:ro
    healthcheck:
      test: ["CMD-SHELL", "pg_isready -U report -d report"]
      interval: 2s
      timeout: 3s
      retries: 20

  redis:
    image: redis:7-alpine
    ports:
      - "6379:6379"
    healthcheck:
      test: ["CMD", "redis-cli", "ping"]
      interval: 2s
      timeout: 3s
      retries: 20

  minio:
    image: quay.io/minio/minio:latest
    command: server /data --console-address ":9001"
    environment:
      MINIO_ROOT_USER: minio
      MINIO_ROOT_PASSWORD: minio12345
    ports:
      - "9000:9000"
      - "9001:9001"
    volumes:
      - miniodata:/data
    healthcheck:
      test: ["CMD", "curl", "-f", "http://localhost:9000/minio/health/live"]
      interval: 2s
      timeout: 3s
      retries: 20

  minio-init:
    image: quay.io/minio/mc:latest
    depends_on:
      minio:
        condition: service_healthy
    entrypoint: >
      /bin/sh -c "
      mc alias set local http://minio:9000 minio minio12345 &&
      mc mb -p local/reports || true &&
      echo 'bucket ready'"

volumes:
  pgdata:
  miniodata:
```

- [ ] **Step 2:** Create `infra/postgres/init.sql` as an empty placeholder with a comment:

```sql
-- Replaced in a later task with the full schema + seed.
SELECT 1;
```

- [ ] **Step 3:** Boot and verify health.

```bash
docker compose up -d postgres redis minio minio-init
docker compose ps
```

Expected: postgres, redis, minio all healthy; minio-init exited 0.

- [ ] **Step 4:** Tear down and commit.

```bash
docker compose down
git add docker-compose.yml infra/
git commit -m "chore(infra): compose stub with postgres, redis, minio

Refs: report-platform-rad"
```

---

# Phase 1 — API foundation

### Task 1.1: Config module (zod-validated env)

**Files:**
- Create: `apps/api/src/config.ts`, `apps/api/tests/unit/config.test.ts`

Rationale: centralizing env parsing behind a zod schema means any future module imports a typed `config` object. Misspelled env var = startup crash, not a `undefined` at runtime.

- [ ] **Step 1:** Install zod + dotenv.

```bash
cd apps/api && npm install --save-exact zod@^3.23.8 dotenv@^16.4.5
```

- [ ] **Step 2 (RED):** Write `apps/api/tests/unit/config.test.ts`:

```ts
import { describe, it, expect } from "vitest";
import { parseConfig } from "../../src/config.js";

describe("parseConfig", () => {
  const base = {
    NODE_ENV: "test",
    PORT: "4000",
    LOG_LEVEL: "info",
    DATABASE_URL: "postgres://u:p@h:5432/d",
    REDIS_URL: "redis://h:6379",
    S3_ENDPOINT: "http://h:9000",
    S3_REGION: "us-east-1",
    S3_BUCKET: "reports",
    S3_ACCESS_KEY: "k",
    S3_SECRET_KEY: "s",
    S3_FORCE_PATH_STYLE: "true",
    FRANKFURTER_URL: "https://api.frankfurter.app",
  };

  it("parses valid env", () => {
    const c = parseConfig(base);
    expect(c.port).toBe(4000);
    expect(c.s3.forcePathStyle).toBe(true);
  });

  it("rejects missing required vars", () => {
    expect(() => parseConfig({ ...base, DATABASE_URL: "" })).toThrow();
  });

  it("coerces numeric PORT", () => {
    const c = parseConfig({ ...base, PORT: "5000" });
    expect(c.port).toBe(5000);
  });
});
```

- [ ] **Step 3:** Run test — expect failure because `config.ts` doesn't exist.

```bash
cd apps/api && npm test -- config
```

- [ ] **Step 4 (GREEN):** Implement `apps/api/src/config.ts`:

```ts
import "dotenv/config";
import { z } from "zod";

const Env = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  PORT: z.string().regex(/^\d+$/).transform(Number),
  LOG_LEVEL: z.enum(["fatal", "error", "warn", "info", "debug", "trace"]).default("info"),
  DATABASE_URL: z.string().url(),
  REDIS_URL: z.string().url(),
  S3_ENDPOINT: z.string().url(),
  S3_REGION: z.string().min(1),
  S3_BUCKET: z.string().min(1),
  S3_ACCESS_KEY: z.string().min(1),
  S3_SECRET_KEY: z.string().min(1),
  S3_FORCE_PATH_STYLE: z.enum(["true", "false"]).transform((v) => v === "true"),
  FRANKFURTER_URL: z.string().url(),
});

export type Config = {
  nodeEnv: "development" | "test" | "production";
  port: number;
  logLevel: "fatal" | "error" | "warn" | "info" | "debug" | "trace";
  databaseUrl: string;
  redisUrl: string;
  s3: {
    endpoint: string;
    region: string;
    bucket: string;
    accessKey: string;
    secretKey: string;
    forcePathStyle: boolean;
  };
  frankfurterUrl: string;
};

export function parseConfig(env: NodeJS.ProcessEnv | Record<string, string | undefined>): Config {
  const parsed = Env.parse(env);
  return {
    nodeEnv: parsed.NODE_ENV,
    port: parsed.PORT,
    logLevel: parsed.LOG_LEVEL,
    databaseUrl: parsed.DATABASE_URL,
    redisUrl: parsed.REDIS_URL,
    s3: {
      endpoint: parsed.S3_ENDPOINT,
      region: parsed.S3_REGION,
      bucket: parsed.S3_BUCKET,
      accessKey: parsed.S3_ACCESS_KEY,
      secretKey: parsed.S3_SECRET_KEY,
      forcePathStyle: parsed.S3_FORCE_PATH_STYLE,
    },
    frankfurterUrl: parsed.FRANKFURTER_URL,
  };
}

export const config: Config = parseConfig(process.env);
```

Note: the `config` singleton reads `process.env` at import time. In tests we import `parseConfig` directly and pass a synthetic env.

- [ ] **Step 5:** Run test — expect pass.

```bash
cd apps/api && npm test -- config
```

- [ ] **Step 6:** Commit.

```bash
git add apps/api/
git commit -m "feat(api): zod-validated config module

Refs: report-platform-rad"
```

---

### Task 1.2: Logger module (pino)

**Files:**
- Create: `apps/api/src/logger.ts`

No TDD — module is a thin factory over pino. Complexity is in the call sites.

- [ ] **Step 1:** Install pino.

```bash
cd apps/api && npm install --save-exact pino@^9.4.0 pino-pretty@^11.2.2
```

- [ ] **Step 2:** Create `apps/api/src/logger.ts`:

```ts
import pino from "pino";
import { config } from "./config.js";

export const logger = pino({
  level: config.logLevel,
  ...(config.nodeEnv === "development"
    ? { transport: { target: "pino-pretty", options: { colorize: true, singleLine: true } } }
    : {}),
  base: { service: "api" },
});

export type Logger = typeof logger;
```

- [ ] **Step 3:** Typecheck.

```bash
cd apps/api && npm run typecheck
```

- [ ] **Step 4:** Commit.

```bash
git add apps/api/
git commit -m "feat(api): pino logger

Refs: report-platform-rad"
```

---

### Task 1.3: Fastify server skeleton + health route

**Files:**
- Create: `apps/api/src/server.ts` (replace placeholder), `apps/api/src/routes/health.ts`

- [ ] **Step 1:** Install Fastify + plugins.

```bash
cd apps/api && npm install --save-exact fastify@^5.0.0 @fastify/cors@^10.0.0 fastify-type-provider-zod@^4.0.0
```

- [ ] **Step 2:** Create `apps/api/src/routes/health.ts`:

```ts
import type { FastifyInstance } from "fastify";
import { z } from "zod";

export async function healthRoutes(app: FastifyInstance) {
  app.get(
    "/healthz",
    {
      schema: {
        response: {
          200: z.object({
            api: z.literal("ok"),
            version: z.string(),
          }),
        },
      },
    },
    async () => ({ api: "ok" as const, version: process.env.npm_package_version ?? "dev" }),
  );
}
```

- [ ] **Step 3:** Create `apps/api/src/server.ts`:

```ts
import Fastify from "fastify";
import cors from "@fastify/cors";
import { serializerCompiler, validatorCompiler, ZodTypeProvider } from "fastify-type-provider-zod";
import { config } from "./config.js";
import { logger } from "./logger.js";
import { healthRoutes } from "./routes/health.js";

export async function buildApp() {
  const app = Fastify({ loggerInstance: logger }).withTypeProvider<ZodTypeProvider>();
  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);

  await app.register(cors, { origin: true });
  await app.register(healthRoutes);

  return app;
}

async function main() {
  const app = await buildApp();
  await app.listen({ port: config.port, host: "0.0.0.0" });
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((err) => {
    logger.fatal(err, "api failed to start");
    process.exit(1);
  });
}
```

- [ ] **Step 4:** Boot manually and verify `/healthz` returns `{"api":"ok",...}`.

```bash
cd apps/api && cp .env.example .env && sed -i.bak 's|postgres://report:report@postgres|postgres://report:report@localhost|;s|redis://redis|redis://localhost|;s|http://minio|http://localhost|' .env && rm .env.bak
```

```bash
cd apps/api && npx tsx src/server.ts &
sleep 2
curl -sS http://localhost:4000/healthz
kill %1
```

Expected: `{"api":"ok","version":"dev"}`

- [ ] **Step 5:** Commit.

```bash
git add apps/api/
git commit -m "feat(api): Fastify server + /healthz

Refs: report-platform-rad"
```

---

# Phase 2 — Core domain (TDD)

This is where the architectural claim lives. The registry and formatter contracts are the prototype's defense material.

### Task 2.1: `ReportDefinition` types and `defineReport` helper

**Files:**
- Create: `apps/api/src/reports/types.ts`

- [ ] **Step 1:** Create `apps/api/src/reports/types.ts`:

```ts
import type { z } from "zod";
import type { Logger } from "pino";

export const REPORT_FORMATS = ["xlsx", "pdf"] as const;
export type ReportFormat = (typeof REPORT_FORMATS)[number];

export type ReportColumnType = "string" | "number" | "date" | "currency";

export interface ReportColumn {
  key: string;
  label: string;
  type: ReportColumnType;
  currency?: string;
}

export interface ReportChart {
  kind: "bar" | "line";
  title: string;
  xKey: string;
  yKey: string;
}

export interface ReportRows {
  columns: ReportColumn[];
  rows: Array<Record<string, string | number | Date | null>>;
  charts?: ReportChart[];
  meta?: { title: string; generatedAt: Date; filters: Record<string, unknown> };
}

export interface ReportRunContext {
  runId: string;
  logger: Logger;
  progress(pct: number): void;
  signal: AbortSignal;
}

export interface ReportDefinitionMeta {
  id: string;
  title: string;
  description: string;
  formats: ReportFormat[];
  paramsJsonSchema: Record<string, unknown>;
}

export interface ReportDefinition<P = unknown> extends ReportDefinitionMeta {
  paramsSchema: z.ZodType<P>;
  execute(input: { params: P; ctx: ReportRunContext }): Promise<ReportRows>;
}
```

- [ ] **Step 2:** Typecheck.

```bash
cd apps/api && npm run typecheck
```

- [ ] **Step 3:** Commit.

```bash
git add apps/api/
git commit -m "feat(api): ReportDefinition types

Refs: report-platform-rad"
```

---

### Task 2.2: Registry — TDD

**Files:**
- Create: `apps/api/src/reports/registry.ts`, `apps/api/tests/unit/registry.test.ts`

- [ ] **Step 1:** Install zod-to-json-schema.

```bash
cd apps/api && npm install --save-exact zod-to-json-schema@^3.23.5
```

- [ ] **Step 2 (RED):** Write `apps/api/tests/unit/registry.test.ts`:

```ts
import { describe, it, expect, beforeEach } from "vitest";
import { z } from "zod";
import { Registry, defineReport } from "../../src/reports/registry.js";

const fixture = defineReport({
  id: "fx",
  title: "FX Rates",
  description: "demo",
  formats: ["xlsx"],
  paramsSchema: z.object({ base: z.string() }),
  async execute() {
    return { columns: [], rows: [] };
  },
});

const fixture2 = defineReport({
  id: "sales",
  title: "Sales",
  description: "demo",
  formats: ["xlsx", "pdf"],
  paramsSchema: z.object({ from: z.string(), to: z.string() }),
  async execute() {
    return { columns: [], rows: [] };
  },
});

describe("Registry", () => {
  let r: Registry;
  beforeEach(() => {
    r = new Registry();
  });

  it("registers a definition and lists its meta", () => {
    r.register(fixture);
    const list = r.list();
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ id: "fx", formats: ["xlsx"] });
    expect(list[0]?.paramsJsonSchema).toBeTypeOf("object");
  });

  it("gets a definition by id", () => {
    r.register(fixture);
    expect(r.get("fx")).toBe(fixture);
    expect(r.get("missing")).toBeUndefined();
  });

  it("rejects duplicate ids", () => {
    r.register(fixture);
    expect(() => r.register(fixture)).toThrow(/already registered/);
  });

  it("lists multiple definitions preserving registration order", () => {
    r.register(fixture);
    r.register(fixture2);
    expect(r.list().map((m) => m.id)).toEqual(["fx", "sales"]);
  });

  it("strips paramsSchema from list output (meta only)", () => {
    r.register(fixture);
    const meta = r.list()[0]!;
    expect("paramsSchema" in meta).toBe(false);
  });
});
```

- [ ] **Step 3:** Run — expect failure (no `Registry` / `defineReport`).

```bash
cd apps/api && npm test -- registry
```

- [ ] **Step 4 (GREEN):** Implement `apps/api/src/reports/registry.ts`:

```ts
import { zodToJsonSchema } from "zod-to-json-schema";
import type {
  ReportDefinition,
  ReportDefinitionMeta,
} from "./types.js";

export function defineReport<P>(
  def: Omit<ReportDefinition<P>, "paramsJsonSchema">,
): ReportDefinition<P> {
  const paramsJsonSchema = zodToJsonSchema(def.paramsSchema, {
    target: "jsonSchema7",
    $refStrategy: "none",
  }) as Record<string, unknown>;
  return { ...def, paramsJsonSchema };
}

export class Registry {
  private readonly defs = new Map<string, ReportDefinition<unknown>>();
  private readonly order: string[] = [];

  register(def: ReportDefinition<unknown>): void {
    if (this.defs.has(def.id)) {
      throw new Error(`Report '${def.id}' is already registered`);
    }
    this.defs.set(def.id, def);
    this.order.push(def.id);
  }

  get(id: string): ReportDefinition<unknown> | undefined {
    return this.defs.get(id);
  }

  list(): ReportDefinitionMeta[] {
    return this.order.map((id) => {
      const d = this.defs.get(id)!;
      const { paramsSchema: _ps, execute: _ex, ...meta } = d;
      return meta;
    });
  }
}

export const registry = new Registry();
```

- [ ] **Step 5:** Run — expect pass.

```bash
cd apps/api && npm test -- registry
```

- [ ] **Step 6:** Commit.

```bash
git add apps/api/
git commit -m "feat(api): report registry with defineReport helper

Refs: report-platform-rad"
```

---

### Task 2.3: Formatter interface + registry

**Files:**
- Create: `apps/api/src/formatters/types.ts`, `apps/api/src/formatters/index.ts`

- [ ] **Step 1:** Create `apps/api/src/formatters/types.ts`:

```ts
import type { Readable } from "node:stream";
import type { ReportFormat, ReportRows } from "../reports/types.js";

export interface Formatter {
  format: ReportFormat;
  mime: string;
  extension: string;
  encode(rows: ReportRows): Promise<Buffer | Readable>;
}
```

- [ ] **Step 2:** Create `apps/api/src/formatters/index.ts`:

```ts
import type { Formatter } from "./types.js";
import type { ReportFormat } from "../reports/types.js";

const formatters = new Map<ReportFormat, Formatter>();

export function registerFormatter(f: Formatter): void {
  if (formatters.has(f.format)) {
    throw new Error(`Formatter for ${f.format} already registered`);
  }
  formatters.set(f.format, f);
}

export function getFormatter(format: ReportFormat): Formatter {
  const f = formatters.get(format);
  if (!f) throw new Error(`No formatter registered for ${format}`);
  return f;
}
```

- [ ] **Step 3:** Typecheck.

- [ ] **Step 4:** Commit.

```bash
git add apps/api/
git commit -m "feat(api): formatter interface and registry

Refs: report-platform-rad"
```

---

### Task 2.4: XLSX formatter — TDD

**Files:**
- Create: `apps/api/src/formatters/xlsx.ts`, `apps/api/tests/unit/xlsx-formatter.test.ts`

- [ ] **Step 1:** Install ExcelJS.

```bash
cd apps/api && npm install --save-exact exceljs@^4.4.0
```

- [ ] **Step 2 (RED):** Write `apps/api/tests/unit/xlsx-formatter.test.ts`:

```ts
import { describe, it, expect } from "vitest";
import ExcelJS from "exceljs";
import { xlsxFormatter } from "../../src/formatters/xlsx.js";
import type { ReportRows } from "../../src/reports/types.js";

const rows: ReportRows = {
  columns: [
    { key: "day", label: "Day", type: "date" },
    { key: "amount", label: "Amount", type: "currency", currency: "USD" },
    { key: "note", label: "Note", type: "string" },
  ],
  rows: [
    { day: new Date("2026-01-01T00:00:00Z"), amount: 1234.56, note: "hello" },
    { day: new Date("2026-01-02T00:00:00Z"), amount: 0, note: null },
  ],
  meta: {
    title: "Test",
    generatedAt: new Date("2026-04-15T10:00:00Z"),
    filters: { a: 1 },
  },
};

describe("xlsxFormatter", () => {
  it("encodes rows into an xlsx buffer with header + data rows", async () => {
    const buf = await xlsxFormatter.encode(rows);
    expect(buf).toBeInstanceOf(Buffer);

    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buf as Buffer);
    const sheet = wb.worksheets[0]!;

    // Row 1: title; Row 2: generated at; Row 3: blank; Row 4: headers; Rows 5+: data.
    const header = sheet.getRow(4);
    expect(header.getCell(1).value).toBe("Day");
    expect(header.getCell(2).value).toBe("Amount");
    expect(header.getCell(3).value).toBe("Note");

    const first = sheet.getRow(5);
    expect(first.getCell(1).value).toBeInstanceOf(Date);
    expect(first.getCell(2).value).toBe(1234.56);
    expect(first.getCell(3).value).toBe("hello");

    const second = sheet.getRow(6);
    expect(second.getCell(3).value).toBeNull();
  });

  it("applies a currency format code to currency columns", async () => {
    const buf = await xlsxFormatter.encode(rows);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buf as Buffer);
    const sheet = wb.worksheets[0]!;
    const cell = sheet.getRow(5).getCell(2);
    expect(cell.numFmt).toMatch(/USD/);
  });
});
```

- [ ] **Step 3:** Run — expect failure.

- [ ] **Step 4 (GREEN):** Implement `apps/api/src/formatters/xlsx.ts`:

```ts
import ExcelJS from "exceljs";
import type { Formatter } from "./types.js";
import type { ReportColumn, ReportRows } from "../reports/types.js";

function numFmtFor(col: ReportColumn): string | undefined {
  switch (col.type) {
    case "currency":
      return `#,##0.00 "${col.currency ?? "USD"}"`;
    case "date":
      return "yyyy-mm-dd";
    case "number":
      return "#,##0.##";
    default:
      return undefined;
  }
}

export const xlsxFormatter: Formatter = {
  format: "xlsx",
  mime: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  extension: "xlsx",
  async encode(rows: ReportRows): Promise<Buffer> {
    const wb = new ExcelJS.Workbook();
    const sheet = wb.addWorksheet("Report");

    if (rows.meta) {
      sheet.addRow([rows.meta.title]);
      sheet.getRow(1).font = { bold: true, size: 14 };
      sheet.addRow([`Generated: ${rows.meta.generatedAt.toISOString()}`]);
      sheet.addRow([]);
    }

    const headerRowIndex = rows.meta ? 4 : 1;
    sheet.addRow(rows.columns.map((c) => c.label));
    sheet.getRow(headerRowIndex).font = { bold: true };

    for (const r of rows.rows) {
      sheet.addRow(rows.columns.map((c) => r[c.key] ?? null));
    }

    rows.columns.forEach((col, idx) => {
      const fmt = numFmtFor(col);
      if (fmt) {
        const colLetter = sheet.getColumn(idx + 1);
        colLetter.numFmt = fmt;
      }
      sheet.getColumn(idx + 1).width = Math.max(col.label.length + 2, 14);
    });

    const ab = await wb.xlsx.writeBuffer();
    return Buffer.from(ab as ArrayBuffer);
  },
};
```

- [ ] **Step 5:** Run — expect pass.

- [ ] **Step 6:** Register formatter. Create `apps/api/src/formatters/register.ts`:

```ts
import { registerFormatter } from "./index.js";
import { xlsxFormatter } from "./xlsx.js";

registerFormatter(xlsxFormatter);
```

- [ ] **Step 7:** Commit.

```bash
git add apps/api/
git commit -m "feat(api): XLSX formatter (tested)

Refs: report-platform-rad"
```

---

### Task 2.5: PDF formatter — smoke tested

**Files:**
- Create: `apps/api/src/formatters/pdf.ts`, `apps/api/tests/unit/pdf-formatter.test.ts`

PDF rendering quality is hard to unit-test beyond "produces bytes that start with `%PDF`". We smoke-test that, and a human inspects the output during defense.

- [ ] **Step 1:** Install pdfkit + types.

```bash
cd apps/api && npm install --save-exact pdfkit@^0.15.0 @types/pdfkit@^0.13.5
```

- [ ] **Step 2 (RED):** Write `apps/api/tests/unit/pdf-formatter.test.ts`:

```ts
import { describe, it, expect } from "vitest";
import { pdfFormatter } from "../../src/formatters/pdf.js";
import type { ReportRows } from "../../src/reports/types.js";

const rows: ReportRows = {
  columns: [
    { key: "day", label: "Day", type: "date" },
    { key: "amount", label: "Amount", type: "currency", currency: "USD" },
  ],
  rows: [
    { day: new Date("2026-01-01T00:00:00Z"), amount: 100 },
    { day: new Date("2026-01-02T00:00:00Z"), amount: 200 },
  ],
  charts: [{ kind: "bar", title: "Amount by day", xKey: "day", yKey: "amount" }],
  meta: { title: "Sales", generatedAt: new Date(), filters: {} },
};

describe("pdfFormatter", () => {
  it("produces a valid PDF byte stream", async () => {
    const out = await pdfFormatter.encode(rows);
    const buf = Buffer.isBuffer(out) ? out : await streamToBuf(out);
    expect(buf.slice(0, 4).toString()).toBe("%PDF");
    expect(buf.length).toBeGreaterThan(500);
  });
});

async function streamToBuf(s: NodeJS.ReadableStream): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const c of s) chunks.push(Buffer.from(c));
  return Buffer.concat(chunks);
}
```

- [ ] **Step 3:** Run — expect failure.

- [ ] **Step 4 (GREEN):** Implement `apps/api/src/formatters/pdf.ts`:

```ts
import PDFDocument from "pdfkit";
import type { Formatter } from "./types.js";
import type { ReportColumn, ReportRows } from "../reports/types.js";

function cellToString(value: unknown, col: ReportColumn): string {
  if (value === null || value === undefined) return "";
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  if (col.type === "currency" && typeof value === "number") {
    return `${value.toFixed(2)} ${col.currency ?? ""}`.trim();
  }
  return String(value);
}

function drawBarChart(
  doc: InstanceType<typeof PDFDocument>,
  chart: NonNullable<ReportRows["charts"]>[number],
  rows: ReportRows["rows"],
  cols: ReportColumn[],
) {
  const xCol = cols.find((c) => c.key === chart.xKey);
  const yCol = cols.find((c) => c.key === chart.yKey);
  if (!xCol || !yCol) return;
  const values = rows
    .map((r) => Number(r[chart.yKey] ?? 0))
    .filter((n) => Number.isFinite(n));
  const max = Math.max(1, ...values);
  const left = 50;
  const top = doc.y + 20;
  const width = 500;
  const height = 150;
  doc.fontSize(12).text(chart.title, left, top - 16);
  const barW = width / Math.max(1, values.length);
  values.forEach((v, i) => {
    const h = (v / max) * height;
    doc.rect(left + i * barW + 2, top + height - h, barW - 4, h).fill("#333");
  });
  doc.fillColor("#000");
  doc.moveDown(8);
}

export const pdfFormatter: Formatter = {
  format: "pdf",
  mime: "application/pdf",
  extension: "pdf",
  async encode(rows: ReportRows): Promise<Buffer> {
    return await new Promise((resolve, reject) => {
      const doc = new PDFDocument({ margin: 50, size: "A4" });
      const chunks: Buffer[] = [];
      doc.on("data", (c) => chunks.push(c));
      doc.on("end", () => resolve(Buffer.concat(chunks)));
      doc.on("error", reject);

      if (rows.meta) {
        doc.fontSize(18).text(rows.meta.title);
        doc.fontSize(10).fillColor("#666").text(
          `Generated: ${rows.meta.generatedAt.toISOString()}`,
        );
        doc.fillColor("#000");
        doc.moveDown(1);
      }

      if (rows.charts?.length) {
        for (const c of rows.charts) drawBarChart(doc, c, rows.rows, rows.columns);
      }

      doc.fontSize(10);
      const header = rows.columns.map((c) => c.label).join(" | ");
      doc.font("Helvetica-Bold").text(header);
      doc.font("Helvetica");
      for (const r of rows.rows) {
        doc.text(rows.columns.map((c) => cellToString(r[c.key], c)).join(" | "));
      }

      doc.end();
    });
  },
};
```

- [ ] **Step 5:** Run — expect pass.

- [ ] **Step 6:** Update `apps/api/src/formatters/register.ts`:

```ts
import { registerFormatter } from "./index.js";
import { xlsxFormatter } from "./xlsx.js";
import { pdfFormatter } from "./pdf.js";

registerFormatter(xlsxFormatter);
registerFormatter(pdfFormatter);
```

- [ ] **Step 7:** Commit.

```bash
git add apps/api/
git commit -m "feat(api): PDF formatter with bar-chart support (smoke-tested)

Refs: report-platform-rad"
```

---

# Phase 3 — Data layer

### Task 3.1: Postgres schema + seed (`infra/postgres/init.sql`)

**Files:**
- Modify: `infra/postgres/init.sql`

- [ ] **Step 1:** Replace with full schema and seed:

```sql
create extension if not exists "pgcrypto";

create table if not exists products (
  id            uuid primary key default gen_random_uuid(),
  name          text not null,
  category      text not null,
  price_cents   integer not null,
  currency      text not null default 'USD'
);

create table if not exists orders (
  id            uuid primary key default gen_random_uuid(),
  created_at    timestamptz not null default now(),
  product_id    uuid not null references products(id),
  quantity      integer not null check (quantity > 0),
  customer_region text not null
);

create index orders_created_at_idx on orders(created_at);
create index orders_product_idx on orders(product_id);

create table if not exists runs (
  id                uuid primary key default gen_random_uuid(),
  report_id         text not null,
  format            text not null,
  status            text not null,
  params            jsonb not null,
  idempotency_key   text not null,
  progress          integer not null default 0,
  started_at        timestamptz,
  finished_at       timestamptz,
  error             text,
  artifact_key      text,
  artifact_size     bigint,
  artifact_mime     text,
  created_at        timestamptz not null default now()
);

create index runs_report_status_idx on runs(report_id, status);
create index runs_idempotency_idx on runs(idempotency_key, created_at desc);

-- Seed products
insert into products (name, category, price_cents, currency) values
  ('Alpha Widget',  'widgets', 1999, 'USD'),
  ('Beta Widget',   'widgets', 2999, 'USD'),
  ('Gamma Gadget',  'gadgets', 4999, 'USD'),
  ('Delta Gadget',  'gadgets', 7499, 'USD'),
  ('Epsilon Accessory', 'accessories',  999, 'USD'),
  ('Zeta Accessory',    'accessories', 1499, 'USD');

-- Seed ~1500 orders across the past 180 days.
do $$
declare
  p record;
  d timestamptz;
  regions text[] := array['NA','EU','APAC','LATAM'];
begin
  for i in 1..1500 loop
    select id into p from products order by random() limit 1;
    d := now() - (random() * interval '180 days');
    insert into orders (created_at, product_id, quantity, customer_region)
    values (d, p.id, 1 + floor(random()*5)::int, regions[1 + floor(random()*4)::int]);
  end loop;
end $$;
```

- [ ] **Step 2:** Recreate Postgres volume to apply seed cleanly.

```bash
docker compose down -v postgres
docker compose up -d postgres
sleep 3
docker compose exec postgres psql -U report -d report -c "select count(*) from orders;"
```

Expected: `count = 1500`.

- [ ] **Step 3:** Commit.

```bash
git add infra/
git commit -m "feat(db): schema + seed for products, orders, runs

Refs: report-platform-rad"
```

---

### Task 3.2: Drizzle client + schema

**Files:**
- Create: `apps/api/src/db/client.ts`, `apps/api/src/db/schema.ts`

- [ ] **Step 1:** Install drizzle + pg.

```bash
cd apps/api && npm install --save-exact drizzle-orm@^0.36.0 pg@^8.13.0 @types/pg@^8.11.10
```

- [ ] **Step 2:** Create `apps/api/src/db/schema.ts`:

```ts
import { pgTable, text, timestamp, integer, bigint, uuid, jsonb } from "drizzle-orm/pg-core";

export const products = pgTable("products", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  category: text("category").notNull(),
  priceCents: integer("price_cents").notNull(),
  currency: text("currency").notNull().default("USD"),
});

export const orders = pgTable("orders", {
  id: uuid("id").primaryKey().defaultRandom(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  productId: uuid("product_id").notNull().references(() => products.id),
  quantity: integer("quantity").notNull(),
  customerRegion: text("customer_region").notNull(),
});

export type RunStatus = "pending" | "running" | "succeeded" | "failed" | "cancelled";

export const runs = pgTable("runs", {
  id: uuid("id").primaryKey().defaultRandom(),
  reportId: text("report_id").notNull(),
  format: text("format").notNull(),
  status: text("status").$type<RunStatus>().notNull(),
  params: jsonb("params").$type<Record<string, unknown>>().notNull(),
  idempotencyKey: text("idempotency_key").notNull(),
  progress: integer("progress").notNull().default(0),
  startedAt: timestamp("started_at", { withTimezone: true }),
  finishedAt: timestamp("finished_at", { withTimezone: true }),
  error: text("error"),
  artifactKey: text("artifact_key"),
  artifactSize: bigint("artifact_size", { mode: "number" }),
  artifactMime: text("artifact_mime"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export type RunRow = typeof runs.$inferSelect;
export type RunInsert = typeof runs.$inferInsert;
```

- [ ] **Step 3:** Create `apps/api/src/db/client.ts`:

```ts
import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";
import { config } from "../config.js";
import * as schema from "./schema.js";

export const pool = new pg.Pool({ connectionString: config.databaseUrl, max: 10 });
export const db = drizzle(pool, { schema });
export { schema };
```

- [ ] **Step 4:** Typecheck.

- [ ] **Step 5:** Commit.

```bash
git add apps/api/
git commit -m "feat(db): drizzle client + schema

Refs: report-platform-rad"
```

---

### Task 3.3: Frankfurter source with in-memory cache

**Files:**
- Create: `apps/api/src/sources/frankfurter.ts`

- [ ] **Step 1:** Create `apps/api/src/sources/frankfurter.ts`:

```ts
import { config } from "../config.js";
import { logger } from "../logger.js";

interface FrankfurterRangeResponse {
  amount: number;
  base: string;
  start_date: string;
  end_date: string;
  rates: Record<string, Record<string, number>>;
}

const cache = new Map<string, { value: FrankfurterRangeResponse; expiresAt: number }>();
const TTL_MS = 60_000;

export async function fetchRates(params: {
  from: string;
  to: string;
  base: string;
  symbols: string[];
  signal?: AbortSignal;
}): Promise<FrankfurterRangeResponse> {
  const key = `${params.from}|${params.to}|${params.base}|${params.symbols.slice().sort().join(",")}`;
  const hit = cache.get(key);
  if (hit && hit.expiresAt > Date.now()) return hit.value;

  const url = new URL(`${params.from}..${params.to}`, config.frankfurterUrl);
  url.searchParams.set("base", params.base);
  url.searchParams.set("symbols", params.symbols.join(","));

  logger.debug({ url: url.toString() }, "frankfurter fetch");
  const res = await fetch(url, { signal: params.signal });
  if (!res.ok) throw new Error(`Frankfurter ${res.status}: ${await res.text()}`);
  const value = (await res.json()) as FrankfurterRangeResponse;
  cache.set(key, { value, expiresAt: Date.now() + TTL_MS });
  return value;
}
```

- [ ] **Step 2:** Typecheck.

- [ ] **Step 3:** Commit.

```bash
git add apps/api/
git commit -m "feat(api): frankfurter source with in-memory cache

Refs: report-platform-rad"
```

---

### Task 3.4: Orders source (drizzle queries)

**Files:**
- Create: `apps/api/src/sources/orders.ts`

- [ ] **Step 1:** Create `apps/api/src/sources/orders.ts`:

```ts
import { and, gte, lt, sql } from "drizzle-orm";
import { db, schema } from "../db/client.js";

export type SalesGroupBy = "day" | "week" | "month";

export interface SalesSummaryRow {
  period: Date;
  category: string;
  orders: number;
  units: number;
  revenue: number;
  currency: string;
}

export async function salesSummary(params: {
  from: Date;
  to: Date;
  groupBy: SalesGroupBy;
  currency: string;
}): Promise<SalesSummaryRow[]> {
  const bucket = sql<Date>`date_trunc(${params.groupBy}, ${schema.orders.createdAt})`;
  const rows = await db
    .select({
      period: bucket,
      category: schema.products.category,
      orders: sql<number>`count(*)::int`,
      units: sql<number>`coalesce(sum(${schema.orders.quantity}),0)::int`,
      revenue: sql<number>`coalesce(sum(${schema.orders.quantity} * ${schema.products.priceCents}),0)::float / 100`,
    })
    .from(schema.orders)
    .innerJoin(schema.products, sql`${schema.products.id} = ${schema.orders.productId}`)
    .where(
      and(
        gte(schema.orders.createdAt, params.from),
        lt(schema.orders.createdAt, params.to),
        sql`${schema.products.currency} = ${params.currency}`,
      ),
    )
    .groupBy(bucket, schema.products.category)
    .orderBy(bucket, schema.products.category);

  return rows.map((r) => ({ ...r, currency: params.currency }));
}
```

- [ ] **Step 2:** Typecheck.

- [ ] **Step 3:** Commit.

```bash
git add apps/api/
git commit -m "feat(api): orders source (sales summary aggregation)

Refs: report-platform-rad"
```

---

# Phase 4 — Reports

### Task 4.1: Sales Summary report

**Files:**
- Create: `apps/api/src/reports/definitions/sales-summary.report.ts`

- [ ] **Step 1:** Create the report:

```ts
import { z } from "zod";
import { defineReport } from "../registry.js";
import { salesSummary } from "../../sources/orders.js";

const Params = z.object({
  from:     z.string().date().describe("Inclusive start date (YYYY-MM-DD)"),
  to:       z.string().date().describe("Exclusive end date (YYYY-MM-DD)"),
  groupBy:  z.enum(["day", "week", "month"]).default("day"),
  currency: z.enum(["USD"]).default("USD"),
});

export default defineReport({
  id: "sales-summary",
  title: "Sales Summary",
  description: "Revenue, units, and order count by period and product category.",
  formats: ["xlsx", "pdf"],
  paramsSchema: Params,
  async execute({ params, ctx }) {
    ctx.progress(10);
    const rows = await salesSummary({
      from: new Date(params.from),
      to:   new Date(params.to),
      groupBy: params.groupBy,
      currency: params.currency,
    });
    ctx.progress(80);
    return {
      columns: [
        { key: "period",   label: "Period",   type: "date" },
        { key: "category", label: "Category", type: "string" },
        { key: "orders",   label: "Orders",   type: "number" },
        { key: "units",    label: "Units",    type: "number" },
        { key: "revenue",  label: "Revenue",  type: "currency", currency: params.currency },
      ],
      rows: rows.map((r) => ({ ...r })),
      charts: [{ kind: "bar", title: "Revenue by period (aggregated)", xKey: "period", yKey: "revenue" }],
      meta: { title: "Sales Summary", generatedAt: new Date(), filters: params },
    };
  },
});
```

- [ ] **Step 2:** Typecheck.

- [ ] **Step 3:** Commit.

```bash
git add apps/api/
git commit -m "feat(api): sales-summary report

Refs: report-platform-rad"
```

---

### Task 4.2: FX Rates report

**Files:**
- Create: `apps/api/src/reports/definitions/fx-rates.report.ts`

- [ ] **Step 1:** Create:

```ts
import { z } from "zod";
import { defineReport } from "../registry.js";
import { fetchRates } from "../../sources/frankfurter.js";

const Params = z.object({
  from:    z.string().date(),
  to:      z.string().date(),
  base:    z.enum(["USD", "EUR", "GBP", "CHF"]).default("USD"),
  symbols: z.array(z.enum(["USD", "EUR", "GBP", "CHF", "JPY", "CAD", "AUD"]))
             .min(1)
             .default(["EUR", "GBP", "JPY"]),
});

export default defineReport({
  id: "fx-rates",
  title: "FX Rates",
  description: "Daily exchange rates from a public API over a date range.",
  formats: ["xlsx"],
  paramsSchema: Params,
  async execute({ params, ctx }) {
    ctx.progress(10);
    const data = await fetchRates({
      from: params.from,
      to: params.to,
      base: params.base,
      symbols: params.symbols,
      signal: ctx.signal,
    });
    ctx.progress(70);

    const columns = [
      { key: "date", label: "Date", type: "date" as const },
      ...params.symbols.map((s) => ({ key: s, label: s, type: "number" as const })),
    ];

    const rows = Object.entries(data.rates)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([date, rates]) => {
        const row: Record<string, string | number | Date | null> = { date: new Date(date) };
        for (const s of params.symbols) row[s] = rates[s] ?? null;
        return row;
      });

    return {
      columns,
      rows,
      meta: { title: `FX Rates (base ${params.base})`, generatedAt: new Date(), filters: params },
    };
  },
});
```

- [ ] **Step 2:** Typecheck.

- [ ] **Step 3:** Commit.

```bash
git add apps/api/
git commit -m "feat(api): fx-rates report

Refs: report-platform-rad"
```

---

### Task 4.3: Report bootstrap (auto-register)

**Files:**
- Create: `apps/api/src/reports/bootstrap.ts`

- [ ] **Step 1:** Create `apps/api/src/reports/bootstrap.ts`:

```ts
import { registry } from "./registry.js";
import salesSummary from "./definitions/sales-summary.report.js";
import fxRates from "./definitions/fx-rates.report.js";

let booted = false;
export function bootstrapReports(): void {
  if (booted) return;
  registry.register(salesSummary as never);
  registry.register(fxRates as never);
  booted = true;
}
```

Yes, these two imports are explicit. Vite-style glob imports work in Vite; Node's ESM loader does not have `import.meta.glob`. The spec's "new report = one file" story means authors add a file in `definitions/` *and* a one-line import here. That one-line is a small price for not running a codegen step on the server — and it's where collisions surface.

- [ ] **Step 2:** Typecheck.

- [ ] **Step 3:** Commit.

```bash
git add apps/api/
git commit -m "feat(api): report bootstrap (explicit registration)

Refs: report-platform-rad"
```

---

# Phase 5 — Runs (create, read, execute)

### Task 5.1: Idempotency key — TDD

**Files:**
- Create: `apps/api/src/runs/idempotency.ts`, `apps/api/tests/unit/idempotency-key.test.ts`

- [ ] **Step 1 (RED):** Write test:

```ts
import { describe, it, expect } from "vitest";
import { idempotencyKey } from "../../src/runs/idempotency.js";

describe("idempotencyKey", () => {
  it("produces identical keys for same inputs regardless of param key order", () => {
    const a = idempotencyKey("r", "xlsx", { b: 1, a: 2 });
    const b = idempotencyKey("r", "xlsx", { a: 2, b: 1 });
    expect(a).toBe(b);
  });

  it("produces different keys for different reports or formats", () => {
    const base = { from: "2026-01-01", to: "2026-01-31" };
    const k1 = idempotencyKey("r1", "xlsx", base);
    const k2 = idempotencyKey("r2", "xlsx", base);
    const k3 = idempotencyKey("r1", "pdf",  base);
    expect(new Set([k1, k2, k3]).size).toBe(3);
  });

  it("produces different keys for different params", () => {
    const k1 = idempotencyKey("r", "xlsx", { from: "2026-01-01" });
    const k2 = idempotencyKey("r", "xlsx", { from: "2026-01-02" });
    expect(k1).not.toBe(k2);
  });

  it("handles nested objects and arrays deterministically", () => {
    const k1 = idempotencyKey("r", "xlsx", { s: ["b", "a"], n: { y: 1, x: 2 } });
    const k2 = idempotencyKey("r", "xlsx", { n: { x: 2, y: 1 }, s: ["b", "a"] });
    expect(k1).toBe(k2);
  });
});
```

- [ ] **Step 2:** Run — expect failure.

- [ ] **Step 3 (GREEN):** Implement `apps/api/src/runs/idempotency.ts`:

```ts
import { createHash } from "node:crypto";

function canonical(value: unknown): unknown {
  if (value === null || typeof value !== "object") return value;
  if (Array.isArray(value)) return value.map(canonical);
  const keys = Object.keys(value as Record<string, unknown>).sort();
  const out: Record<string, unknown> = {};
  for (const k of keys) out[k] = canonical((value as Record<string, unknown>)[k]);
  return out;
}

export function idempotencyKey(reportId: string, format: string, params: unknown): string {
  const payload = JSON.stringify({ reportId, format, params: canonical(params) });
  return createHash("sha256").update(payload).digest("hex");
}
```

- [ ] **Step 4:** Run — expect pass.

- [ ] **Step 5:** Commit.

```bash
git add apps/api/
git commit -m "feat(api): deterministic idempotency key (tested)

Refs: report-platform-rad"
```

---

### Task 5.2: Queue module (BullMQ)

**Files:**
- Create: `apps/api/src/queue/queue.ts`, `apps/api/src/queue/jobs.ts`

- [ ] **Step 1:** Install BullMQ + ioredis.

```bash
cd apps/api && npm install --save-exact bullmq@^5.22.0 ioredis@^5.4.1
```

- [ ] **Step 2:** Create `apps/api/src/queue/queue.ts`:

```ts
import { Queue, QueueEvents } from "bullmq";
import IORedis from "ioredis";
import { config } from "../config.js";

export const connection = new IORedis(config.redisUrl, { maxRetriesPerRequest: null });
export const runsQueue = new Queue("runs", { connection });
export const runsQueueEvents = new QueueEvents("runs", { connection });
```

- [ ] **Step 3:** Create `apps/api/src/queue/jobs.ts`:

```ts
import { runsQueue } from "./queue.js";
import type { ReportFormat } from "../reports/types.js";

export interface RunJobPayload {
  runId: string;
  reportId: string;
  format: ReportFormat;
  params: Record<string, unknown>;
}

export async function enqueueRunJob(payload: RunJobPayload): Promise<void> {
  await runsQueue.add(
    "run",
    payload,
    {
      jobId: payload.runId,
      attempts: 2,
      backoff: { type: "exponential", delay: 2_000 },
      removeOnComplete: { age: 3600, count: 1000 },
      removeOnFail: { age: 3600 * 24 },
    },
  );
}
```

- [ ] **Step 4:** Typecheck.

- [ ] **Step 5:** Commit.

```bash
git add apps/api/
git commit -m "feat(api): BullMQ queue module

Refs: report-platform-rad"
```

---

### Task 5.3: Create run (idempotency + enqueue)

**Files:**
- Create: `apps/api/src/runs/create-run.ts`

- [ ] **Step 1:** Create `apps/api/src/runs/create-run.ts`:

```ts
import { and, eq, gte, ne } from "drizzle-orm";
import { db, schema } from "../db/client.js";
import { registry } from "../reports/registry.js";
import { enqueueRunJob } from "../queue/jobs.js";
import { idempotencyKey } from "./idempotency.js";
import type { ReportFormat } from "../reports/types.js";

export class ReportNotFoundError extends Error { readonly code = "REPORT_NOT_FOUND"; }
export class UnsupportedFormatError extends Error { readonly code = "UNSUPPORTED_FORMAT"; }
export class InvalidParamsError extends Error {
  readonly code = "INVALID_PARAMS";
  constructor(public issues: unknown) { super("invalid params"); }
}

export interface CreateRunResult {
  runId: string;
  reused: boolean;
}

const WINDOW_MS = 5 * 60 * 1000;

export async function createRun(input: {
  reportId: string;
  format: ReportFormat;
  params: unknown;
}): Promise<CreateRunResult> {
  const def = registry.get(input.reportId);
  if (!def) throw new ReportNotFoundError(input.reportId);
  if (!def.formats.includes(input.format)) throw new UnsupportedFormatError(input.format);

  const parsed = def.paramsSchema.safeParse(input.params);
  if (!parsed.success) throw new InvalidParamsError(parsed.error.issues);

  const key = idempotencyKey(input.reportId, input.format, parsed.data);
  const cutoff = new Date(Date.now() - WINDOW_MS);

  const existing = await db
    .select({ id: schema.runs.id })
    .from(schema.runs)
    .where(
      and(
        eq(schema.runs.idempotencyKey, key),
        gte(schema.runs.createdAt, cutoff),
        ne(schema.runs.status, "failed"),
        ne(schema.runs.status, "cancelled"),
      ),
    )
    .limit(1);

  if (existing[0]) {
    return { runId: existing[0].id, reused: true };
  }

  const [row] = await db
    .insert(schema.runs)
    .values({
      reportId: input.reportId,
      format: input.format,
      status: "pending",
      params: parsed.data as Record<string, unknown>,
      idempotencyKey: key,
      progress: 0,
    })
    .returning({ id: schema.runs.id });

  if (!row) throw new Error("failed to insert run");

  await enqueueRunJob({
    runId: row.id,
    reportId: input.reportId,
    format: input.format,
    params: parsed.data as Record<string, unknown>,
  });

  return { runId: row.id, reused: false };
}
```

- [ ] **Step 2:** Typecheck.

- [ ] **Step 3:** Commit.

```bash
git add apps/api/
git commit -m "feat(api): create-run with idempotency

Refs: report-platform-rad"
```

---

### Task 5.4: Read run / list runs

**Files:**
- Create: `apps/api/src/runs/read-run.ts`

- [ ] **Step 1:** Create:

```ts
import { and, desc, eq, sql } from "drizzle-orm";
import { db, schema } from "../db/client.js";

export async function getRun(id: string) {
  const rows = await db.select().from(schema.runs).where(eq(schema.runs.id, id)).limit(1);
  return rows[0];
}

export async function listRuns(filters: { reportId?: string; status?: string; limit?: number }) {
  const limit = Math.min(filters.limit ?? 50, 200);
  const conds = [];
  if (filters.reportId) conds.push(eq(schema.runs.reportId, filters.reportId));
  if (filters.status)   conds.push(sql`${schema.runs.status} = ${filters.status}`);
  return db
    .select()
    .from(schema.runs)
    .where(conds.length ? and(...conds) : undefined)
    .orderBy(desc(schema.runs.createdAt))
    .limit(limit);
}
```

- [ ] **Step 2:** Typecheck.

- [ ] **Step 3:** Commit.

```bash
git add apps/api/
git commit -m "feat(api): read/list runs

Refs: report-platform-rad"
```

---

### Task 5.5: Storage (S3/MinIO) + presigned URLs

**Files:**
- Create: `apps/api/src/storage/s3.ts`

- [ ] **Step 1:** Install AWS SDK v3.

```bash
cd apps/api && npm install --save-exact @aws-sdk/client-s3@^3.668.0 @aws-sdk/s3-request-presigner@^3.668.0
```

- [ ] **Step 2:** Create `apps/api/src/storage/s3.ts`:

```ts
import { S3Client, PutObjectCommand, GetObjectCommand } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { config } from "../config.js";

export const s3 = new S3Client({
  endpoint: config.s3.endpoint,
  region: config.s3.region,
  forcePathStyle: config.s3.forcePathStyle,
  credentials: { accessKeyId: config.s3.accessKey, secretAccessKey: config.s3.secretKey },
});

export async function putArtifact(key: string, body: Buffer, contentType: string): Promise<void> {
  await s3.send(new PutObjectCommand({
    Bucket: config.s3.bucket,
    Key: key,
    Body: body,
    ContentType: contentType,
  }));
}

export async function presignGet(key: string, expiresSeconds = 300): Promise<string> {
  const cmd = new GetObjectCommand({ Bucket: config.s3.bucket, Key: key });
  return getSignedUrl(s3, cmd, { expiresIn: expiresSeconds });
}
```

- [ ] **Step 3:** Typecheck.

- [ ] **Step 4:** Commit.

```bash
git add apps/api/
git commit -m "feat(api): S3/MinIO client + presign

Refs: report-platform-rad"
```

---

### Task 5.6: Execute run (worker pipeline)

**Files:**
- Create: `apps/api/src/runs/execute-run.ts`

- [ ] **Step 1:** Create:

```ts
import { eq } from "drizzle-orm";
import { db, schema } from "../db/client.js";
import { registry } from "../reports/registry.js";
import { getFormatter } from "../formatters/index.js";
import { putArtifact } from "../storage/s3.js";
import { logger } from "../logger.js";
import type { ReportFormat, ReportRunContext } from "../reports/types.js";
import type { RunJobPayload } from "../queue/jobs.js";

export async function executeRun(
  payload: RunJobPayload,
  opts: { reportProgress: (pct: number) => void; signal: AbortSignal },
): Promise<void> {
  const log = logger.child({ runId: payload.runId, reportId: payload.reportId });
  await db.update(schema.runs)
    .set({ status: "running", startedAt: new Date() })
    .where(eq(schema.runs.id, payload.runId));

  try {
    const def = registry.get(payload.reportId);
    if (!def) throw new Error(`unknown report ${payload.reportId}`);

    const ctx: ReportRunContext = {
      runId: payload.runId,
      logger: log,
      progress: (pct) => {
        const clamped = Math.max(0, Math.min(100, Math.round(pct)));
        opts.reportProgress(clamped);
        void db.update(schema.runs).set({ progress: clamped }).where(eq(schema.runs.id, payload.runId));
      },
      signal: opts.signal,
    };

    const rows = await def.execute({ params: payload.params as never, ctx });
    const formatter = getFormatter(payload.format as ReportFormat);
    const out = await formatter.encode(rows);
    const buf = Buffer.isBuffer(out) ? out : await streamToBuffer(out);

    const key = `runs/${payload.runId}/${payload.reportId}.${formatter.extension}`;
    await putArtifact(key, buf, formatter.mime);

    await db.update(schema.runs).set({
      status: "succeeded",
      finishedAt: new Date(),
      progress: 100,
      artifactKey: key,
      artifactSize: buf.length,
      artifactMime: formatter.mime,
    }).where(eq(schema.runs.id, payload.runId));

    log.info({ key, size: buf.length }, "run succeeded");
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    log.error({ err }, "run failed");
    await db.update(schema.runs).set({
      status: "failed",
      finishedAt: new Date(),
      error: msg.slice(0, 2000),
    }).where(eq(schema.runs.id, payload.runId));
    throw err;
  }
}

async function streamToBuffer(s: NodeJS.ReadableStream): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const c of s) chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c as Uint8Array));
  return Buffer.concat(chunks);
}
```

- [ ] **Step 2:** Typecheck.

- [ ] **Step 3:** Commit.

```bash
git add apps/api/
git commit -m "feat(api): execute-run worker pipeline

Refs: report-platform-rad"
```

---

### Task 5.7: Worker entrypoint

**Files:**
- Create: `apps/api/src/worker.ts`

- [ ] **Step 1:** Create:

```ts
import { Worker, type Job } from "bullmq";
import { connection } from "./queue/queue.js";
import { executeRun } from "./runs/execute-run.js";
import { bootstrapReports } from "./reports/bootstrap.js";
import "./formatters/register.js";
import { logger } from "./logger.js";
import type { RunJobPayload } from "./queue/jobs.js";

bootstrapReports();

const worker = new Worker<RunJobPayload>(
  "runs",
  async (job: Job<RunJobPayload>) => {
    const ac = new AbortController();
    await executeRun(job.data, {
      reportProgress: (pct) => { void job.updateProgress(pct); },
      signal: ac.signal,
    });
  },
  { connection, concurrency: 2 },
);

worker.on("ready", () => logger.info("worker ready"));
worker.on("failed", (job, err) => logger.warn({ jobId: job?.id, err }, "job failed"));

process.on("SIGTERM", () => { void worker.close().then(() => process.exit(0)); });
process.on("SIGINT",  () => { void worker.close().then(() => process.exit(0)); });
```

- [ ] **Step 2:** Typecheck.

- [ ] **Step 3:** Commit.

```bash
git add apps/api/
git commit -m "feat(api): worker entrypoint

Refs: report-platform-rad"
```

---

# Phase 6 — HTTP API

### Task 6.1: Contracts (shared zod schemas)

**Files:**
- Create: `apps/api/src/contracts.ts`

- [ ] **Step 1:** Create:

```ts
import { z } from "zod";
import { REPORT_FORMATS } from "./reports/types.js";

export const ReportFormatEnum = z.enum(REPORT_FORMATS);

export const ReportMetaOut = z.object({
  id: z.string(),
  title: z.string(),
  description: z.string(),
  formats: z.array(ReportFormatEnum),
  paramsJsonSchema: z.record(z.any()),
});

export const CreateRunIn = z.object({
  params: z.record(z.any()),
  format: ReportFormatEnum,
});

export const CreateRunOut = z.object({
  runId: z.string().uuid(),
});

export const RunSummary = z.object({
  id: z.string().uuid(),
  reportId: z.string(),
  format: ReportFormatEnum,
  status: z.enum(["pending", "running", "succeeded", "failed", "cancelled"]),
  progress: z.number().min(0).max(100),
  createdAt: z.string(),
  startedAt: z.string().nullable(),
  finishedAt: z.string().nullable(),
});

export const RunDetail = RunSummary.extend({
  params: z.record(z.any()),
  error: z.string().nullable(),
  artifactKey: z.string().nullable(),
  artifactSize: z.number().nullable(),
  artifactMime: z.string().nullable(),
});
```

- [ ] **Step 2:** Typecheck.

- [ ] **Step 3:** Commit.

```bash
git add apps/api/
git commit -m "feat(api): shared zod contracts

Refs: report-platform-rad"
```

---

### Task 6.2: `/reports` routes

**Files:**
- Create: `apps/api/src/routes/reports.ts`

- [ ] **Step 1:** Create:

```ts
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { registry } from "../reports/registry.js";
import { ReportMetaOut } from "../contracts.js";

export async function reportsRoutes(app: FastifyInstance) {
  app.get("/reports", {
    schema: { response: { 200: z.array(ReportMetaOut) } },
  }, async () => registry.list());

  app.get("/reports/:id", {
    schema: {
      params: z.object({ id: z.string() }),
      response: { 200: ReportMetaOut, 404: z.object({ error: z.string() }) },
    },
  }, async (req, reply) => {
    const def = registry.get(req.params.id);
    if (!def) return reply.code(404).send({ error: "report not found" });
    const { paramsSchema: _ps, execute: _ex, ...meta } = def;
    return meta;
  });
}
```

- [ ] **Step 2:** Typecheck.

- [ ] **Step 3:** Commit.

```bash
git add apps/api/
git commit -m "feat(api): /reports routes

Refs: report-platform-rad"
```

---

### Task 6.3: `/runs` routes (create, list, get, download)

**Files:**
- Create: `apps/api/src/routes/runs.ts`

- [ ] **Step 1:** Create:

```ts
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import {
  createRun,
  ReportNotFoundError,
  UnsupportedFormatError,
  InvalidParamsError,
} from "../runs/create-run.js";
import { getRun, listRuns } from "../runs/read-run.js";
import { presignGet } from "../storage/s3.js";
import { CreateRunIn, CreateRunOut, RunDetail, RunSummary } from "../contracts.js";

function toSummary(r: Awaited<ReturnType<typeof getRun>>) {
  if (!r) return null;
  return {
    id: r.id,
    reportId: r.reportId,
    format: r.format as "xlsx" | "pdf",
    status: r.status as "pending" | "running" | "succeeded" | "failed" | "cancelled",
    progress: r.progress,
    createdAt: r.createdAt.toISOString(),
    startedAt: r.startedAt?.toISOString() ?? null,
    finishedAt: r.finishedAt?.toISOString() ?? null,
  };
}

function toDetail(r: NonNullable<Awaited<ReturnType<typeof getRun>>>) {
  return {
    ...toSummary(r)!,
    params: r.params,
    error: r.error,
    artifactKey: r.artifactKey,
    artifactSize: r.artifactSize ?? null,
    artifactMime: r.artifactMime,
  };
}

export async function runsRoutes(app: FastifyInstance) {
  app.post("/reports/:id/runs", {
    schema: {
      params: z.object({ id: z.string() }),
      body: CreateRunIn,
      response: {
        200: CreateRunOut,
        202: CreateRunOut,
        404: z.object({ error: z.string() }),
        422: z.object({ error: z.string(), issues: z.any().optional() }),
      },
    },
  }, async (req, reply) => {
    try {
      const { runId, reused } = await createRun({
        reportId: req.params.id,
        format: req.body.format,
        params: req.body.params,
      });
      return reply.code(reused ? 200 : 202).send({ runId });
    } catch (e) {
      if (e instanceof ReportNotFoundError) return reply.code(404).send({ error: "report not found" });
      if (e instanceof UnsupportedFormatError) return reply.code(422).send({ error: "unsupported format" });
      if (e instanceof InvalidParamsError) return reply.code(422).send({ error: "invalid params", issues: e.issues });
      throw e;
    }
  });

  app.get("/runs", {
    schema: {
      querystring: z.object({
        reportId: z.string().optional(),
        status: z.string().optional(),
        limit: z.coerce.number().min(1).max(200).optional(),
      }),
      response: { 200: z.array(RunSummary) },
    },
  }, async (req) => {
    const list = await listRuns(req.query);
    return list.map((r) => toSummary(r)!);
  });

  app.get("/runs/:id", {
    schema: {
      params: z.object({ id: z.string().uuid() }),
      response: { 200: RunDetail, 404: z.object({ error: z.string() }) },
    },
  }, async (req, reply) => {
    const r = await getRun(req.params.id);
    if (!r) return reply.code(404).send({ error: "run not found" });
    return toDetail(r);
  });

  app.get("/runs/:id/file", {
    schema: {
      params: z.object({ id: z.string().uuid() }),
      response: { 302: z.any(), 404: z.object({ error: z.string() }), 409: z.object({ error: z.string() }) },
    },
  }, async (req, reply) => {
    const r = await getRun(req.params.id);
    if (!r) return reply.code(404).send({ error: "run not found" });
    if (r.status !== "succeeded" || !r.artifactKey) {
      return reply.code(409).send({ error: `run is ${r.status}` });
    }
    const url = await presignGet(r.artifactKey, 300);
    return reply.redirect(url, 302);
  });
}
```

- [ ] **Step 2:** Typecheck.

- [ ] **Step 3:** Commit.

```bash
git add apps/api/
git commit -m "feat(api): /runs routes (create/list/get/file)

Refs: report-platform-rad"
```

---

### Task 6.4: OpenAPI + Swagger UI

**Files:**
- Create: `apps/api/src/openapi.ts`
- Modify: `apps/api/src/server.ts`

- [ ] **Step 1:** Install swagger plugins.

```bash
cd apps/api && npm install --save-exact @fastify/swagger@^9.2.0 @fastify/swagger-ui@^5.1.0
```

- [ ] **Step 2:** Create `apps/api/src/openapi.ts`:

```ts
import type { FastifyInstance } from "fastify";
import swagger from "@fastify/swagger";
import swaggerUi from "@fastify/swagger-ui";
import { jsonSchemaTransform } from "fastify-type-provider-zod";

export async function registerOpenapi(app: FastifyInstance) {
  await app.register(swagger, {
    openapi: {
      info: { title: "Report Platform API", version: "0.0.0" },
      servers: [{ url: "http://localhost:4000" }],
    },
    transform: jsonSchemaTransform,
  });
  await app.register(swaggerUi, { routePrefix: "/docs" });
}
```

- [ ] **Step 3:** Modify `apps/api/src/server.ts` to register reports, runs, openapi, and bootstrap reports:

```ts
import Fastify from "fastify";
import cors from "@fastify/cors";
import { serializerCompiler, validatorCompiler, ZodTypeProvider } from "fastify-type-provider-zod";
import { config } from "./config.js";
import { logger } from "./logger.js";
import { healthRoutes } from "./routes/health.js";
import { reportsRoutes } from "./routes/reports.js";
import { runsRoutes } from "./routes/runs.js";
import { registerOpenapi } from "./openapi.js";
import { bootstrapReports } from "./reports/bootstrap.js";
import "./formatters/register.js";

export async function buildApp() {
  bootstrapReports();
  const app = Fastify({ loggerInstance: logger }).withTypeProvider<ZodTypeProvider>();
  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);

  await app.register(cors, { origin: true });
  await registerOpenapi(app);
  await app.register(healthRoutes);
  await app.register(reportsRoutes);
  await app.register(runsRoutes);
  return app;
}

async function main() {
  const app = await buildApp();
  await app.listen({ port: config.port, host: "0.0.0.0" });
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((err) => {
    logger.fatal(err, "api failed to start");
    process.exit(1);
  });
}
```

- [ ] **Step 4:** Boot with compose up, curl `/openapi.json` and `/reports`.

```bash
docker compose up -d postgres redis minio minio-init
cd apps/api && npx tsx src/server.ts &
sleep 2
curl -sS http://localhost:4000/reports | head -c 400 ; echo
curl -sS http://localhost:4000/openapi.json | head -c 200 ; echo
kill %1
```

Expected: list of reports; openapi json begins `{"openapi":"3.0.3",...`.

- [ ] **Step 5:** Commit.

```bash
git add apps/api/
git commit -m "feat(api): OpenAPI + Swagger UI; wire all routes

Refs: report-platform-rad"
```

---

# Phase 7 — Frontend

### Task 7.1: OpenAPI type generation

**Files:**
- Create: `apps/web/src/api/types.ts` (generated)
- Modify: `apps/web/package.json` (add script)

- [ ] **Step 1:** Install codegen + dev HTTP client type.

```bash
cd apps/web && npm install --save-exact --save-dev openapi-typescript@^7.4.0
```

- [ ] **Step 2:** Add scripts to `apps/web/package.json`:

```json
"scripts": {
  "dev": "vite",
  "build": "tsc -b && vite build",
  "preview": "vite preview",
  "codegen:api": "openapi-typescript http://localhost:4000/openapi.json -o src/api/types.ts",
  "typecheck": "tsc --noEmit"
}
```

- [ ] **Step 3:** With api running, generate types.

```bash
cd apps/web && mkdir -p src/api && npm run codegen:api
```

- [ ] **Step 4:** Commit.

```bash
git add apps/web/
git commit -m "chore(web): openapi-typescript codegen

Refs: report-platform-rad"
```

---

### Task 7.2: Fetch client + TanStack Query hooks

**Files:**
- Create: `apps/web/src/api/client.ts`, `apps/web/src/api/hooks.ts`, `apps/web/src/main.tsx` (modify)

- [ ] **Step 1:** Create `apps/web/src/api/client.ts`:

```ts
import type { paths } from "./types";

const BASE = import.meta.env.VITE_API_URL ?? "http://localhost:4000";

export class ApiError extends Error {
  constructor(public status: number, public body: unknown) {
    super(`API ${status}`);
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${BASE}${path}`, {
    headers: { "content-type": "application/json", ...(init?.headers ?? {}) },
    ...init,
  });
  if (!res.ok) throw new ApiError(res.status, await res.json().catch(() => null));
  return (await res.json()) as T;
}

type Reports = paths["/reports"]["get"]["responses"]["200"]["content"]["application/json"];
type Report  = paths["/reports/{id}"]["get"]["responses"]["200"]["content"]["application/json"];
type Runs    = paths["/runs"]["get"]["responses"]["200"]["content"]["application/json"];
type Run     = paths["/runs/{id}"]["get"]["responses"]["200"]["content"]["application/json"];
type CreateRunBody = paths["/reports/{id}/runs"]["post"]["requestBody"]["content"]["application/json"];
type CreateRunOut  = paths["/reports/{id}/runs"]["post"]["responses"]["202"]["content"]["application/json"];

export const api = {
  listReports:  () => request<Reports>("/reports"),
  getReport:    (id: string) => request<Report>(`/reports/${encodeURIComponent(id)}`),
  listRuns:     (q?: { reportId?: string; status?: string }) => {
    const s = new URLSearchParams();
    if (q?.reportId) s.set("reportId", q.reportId);
    if (q?.status) s.set("status", q.status);
    const qs = s.toString();
    return request<Runs>(`/runs${qs ? `?${qs}` : ""}`);
  },
  getRun:       (id: string) => request<Run>(`/runs/${id}`),
  createRun:    (id: string, body: CreateRunBody) =>
    request<CreateRunOut>(`/reports/${encodeURIComponent(id)}/runs`, {
      method: "POST",
      body: JSON.stringify(body),
    }),
  fileUrl:      (id: string) => `${BASE}/runs/${id}/file`,
};
```

- [ ] **Step 2:** Create `apps/web/src/api/hooks.ts`:

```ts
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "./client";

export function useReports() {
  return useQuery({ queryKey: ["reports"], queryFn: api.listReports });
}

export function useReport(id: string) {
  return useQuery({ queryKey: ["report", id], queryFn: () => api.getReport(id), enabled: !!id });
}

export function useRuns(q?: { reportId?: string; status?: string }) {
  return useQuery({
    queryKey: ["runs", q],
    queryFn: () => api.listRuns(q),
    refetchInterval: 3_000,
  });
}

export function useRun(id: string) {
  return useQuery({
    queryKey: ["run", id],
    queryFn: () => api.getRun(id),
    refetchInterval: (q) => {
      const s = q.state.data?.status;
      return s === "pending" || s === "running" ? 1500 : false;
    },
    enabled: !!id,
  });
}

export function useCreateRun(reportId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: Parameters<typeof api.createRun>[1]) => api.createRun(reportId, body),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ["runs"] }); },
  });
}
```

- [ ] **Step 3:** Modify `apps/web/src/main.tsx` to provide QueryClient and Router:

```tsx
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Router } from "./router";
import "./index.css";

const queryClient = new QueryClient({
  defaultOptions: { queries: { retry: 1, refetchOnWindowFocus: false } },
});

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <Router />
      </BrowserRouter>
    </QueryClientProvider>
  </StrictMode>,
);
```

- [ ] **Step 4:** Commit (Router file added in next task).

---

### Task 7.3: Shell layout + router + shadcn primitives

**Files:**
- Create: `apps/web/src/router.tsx`, `apps/web/src/components/Shell.tsx`, `apps/web/src/components/ui/{button,card,input,select,skeleton,badge,progress}.tsx`, `apps/web/src/components/RunStatusBadge.tsx`

- [ ] **Step 1:** Create shadcn primitives. For brevity in this plan, each primitive is a thin wrapper around a styled native element. Template (for `button.tsx`):

```tsx
import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "../../lib/utils";

const buttonVariants = cva(
  "inline-flex items-center justify-center whitespace-nowrap rounded-md text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-900 disabled:pointer-events-none disabled:opacity-50",
  {
    variants: {
      variant: {
        default: "bg-zinc-900 text-white hover:bg-zinc-800",
        outline: "border border-zinc-300 bg-white hover:bg-zinc-50",
        ghost: "hover:bg-zinc-100",
        destructive: "bg-red-600 text-white hover:bg-red-500",
      },
      size: { default: "h-9 px-4", sm: "h-8 px-3 text-xs", icon: "h-9 w-9" },
    },
    defaultVariants: { variant: "default", size: "default" },
  },
);

export interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonVariants> {}

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant, size, ...props }, ref) => (
    <button ref={ref} className={cn(buttonVariants({ variant, size }), className)} {...props} />
  ),
);
Button.displayName = "Button";
```

Create analogous small primitives for `card`, `input`, `select`, `skeleton`, `badge`, `progress`. Keep each under 40 lines; copy the shadcn "neutral" palette semantics.

- [ ] **Step 2:** Create `apps/web/src/components/RunStatusBadge.tsx`:

```tsx
import { Badge } from "./ui/badge";

const tone: Record<string, string> = {
  pending:   "bg-zinc-200 text-zinc-800",
  running:   "bg-blue-200 text-blue-900",
  succeeded: "bg-emerald-200 text-emerald-900",
  failed:    "bg-red-200 text-red-900",
  cancelled: "bg-zinc-300 text-zinc-800",
};

export function RunStatusBadge({ status }: { status: string }) {
  return <Badge className={tone[status] ?? tone.pending}>{status}</Badge>;
}
```

- [ ] **Step 3:** Create `apps/web/src/components/Shell.tsx`:

```tsx
import { Link, Outlet, useLocation } from "react-router";
import { cn } from "../lib/utils";

const nav = [
  { to: "/reports", label: "Reports" },
  { to: "/runs", label: "Runs" },
];

export function Shell() {
  const loc = useLocation();
  return (
    <div className="min-h-screen bg-zinc-50 text-zinc-900">
      <header className="border-b bg-white">
        <div className="mx-auto max-w-6xl px-6 h-14 flex items-center gap-8">
          <div className="font-semibold">Report Platform</div>
          <nav className="flex gap-2">
            {nav.map((n) => {
              const active = loc.pathname.startsWith(n.to);
              return (
                <Link
                  key={n.to}
                  to={n.to}
                  className={cn(
                    "px-3 h-9 rounded-md flex items-center text-sm",
                    active ? "bg-zinc-100 font-medium" : "hover:bg-zinc-100",
                  )}
                >
                  {n.label}
                </Link>
              );
            })}
          </nav>
        </div>
      </header>
      <main className="mx-auto max-w-6xl p-6">
        <Outlet />
      </main>
    </div>
  );
}
```

- [ ] **Step 4:** Create `apps/web/src/router.tsx`:

```tsx
import { Navigate, Route, Routes } from "react-router";
import { Shell } from "./components/Shell";
import { ReportsPage } from "./pages/ReportsPage";
import { ReportDetailPage } from "./pages/ReportDetailPage";
import { RunsPage } from "./pages/RunsPage";
import { RunDetailPage } from "./pages/RunDetailPage";

export function Router() {
  return (
    <Routes>
      <Route element={<Shell />}>
        <Route index element={<Navigate to="/reports" replace />} />
        <Route path="/reports" element={<ReportsPage />} />
        <Route path="/reports/:id" element={<ReportDetailPage />} />
        <Route path="/runs" element={<RunsPage />} />
        <Route path="/runs/:id" element={<RunDetailPage />} />
      </Route>
    </Routes>
  );
}
```

- [ ] **Step 5:** Commit (stub pages added next task).

---

### Task 7.4: JSON-Schema form renderer (TDD-lite)

**Files:**
- Create: `apps/web/src/components/SchemaForm.tsx`, `apps/web/src/components/SchemaForm.test.tsx`, `apps/web/vitest.config.ts`

- [ ] **Step 1:** Install test deps.

```bash
cd apps/web && npm install --save-exact --save-dev vitest@^2.1.0 jsdom@^25.0.0 @testing-library/react@^16.0.0 @testing-library/dom@^10.4.0 @testing-library/user-event@^14.5.2 @types/react@^19.0.0 @types/react-dom@^19.0.0
```

- [ ] **Step 2:** Create `apps/web/vitest.config.ts`:

```ts
import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  test: { environment: "jsdom", globals: false, include: ["src/**/*.test.tsx"] },
});
```

- [ ] **Step 3 (RED):** Write `SchemaForm.test.tsx`:

```tsx
import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { SchemaForm } from "./SchemaForm";

const schema = {
  type: "object",
  required: ["from", "to"],
  properties: {
    from:     { type: "string", format: "date" },
    to:       { type: "string", format: "date" },
    groupBy:  { type: "string", enum: ["day", "week", "month"], default: "day" },
    currency: { type: "string", enum: ["USD"], default: "USD" },
  },
} as const;

describe("SchemaForm", () => {
  it("renders one field per property, including enums as selects", () => {
    render(<SchemaForm schema={schema as never} onSubmit={() => {}} />);
    expect(screen.getByLabelText(/from/i)).toHaveAttribute("type", "date");
    expect(screen.getByLabelText(/to/i)).toHaveAttribute("type", "date");
    expect(screen.getByLabelText(/groupby/i).tagName).toBe("SELECT");
  });

  it("passes defaults into submit payload", async () => {
    const submit = vi.fn();
    render(<SchemaForm schema={schema as never} onSubmit={submit} />);
    await userEvent.type(screen.getByLabelText(/from/i), "2026-01-01");
    await userEvent.type(screen.getByLabelText(/to/i), "2026-02-01");
    await userEvent.click(screen.getByRole("button", { name: /run/i }));
    expect(submit).toHaveBeenCalledWith(
      expect.objectContaining({ from: "2026-01-01", to: "2026-02-01", groupBy: "day", currency: "USD" }),
    );
  });
});
```

- [ ] **Step 4 (RED run):** `cd apps/web && npx vitest run` → fails (no `SchemaForm`).

- [ ] **Step 5 (GREEN):** Implement `apps/web/src/components/SchemaForm.tsx`:

```tsx
import { useState } from "react";
import { Button } from "./ui/button";

type JsonSchema = {
  type: "object";
  required?: string[];
  properties: Record<string, PropSchema>;
};
type PropSchema =
  | { type: "string"; format?: "date"; enum?: string[]; default?: string; description?: string }
  | { type: "number" | "integer"; default?: number; description?: string }
  | { type: "boolean"; default?: boolean; description?: string }
  | { type: "array"; items: { type: "string"; enum?: string[] }; default?: string[]; description?: string };

function initial(schema: JsonSchema): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, p] of Object.entries(schema.properties)) {
    if ("default" in p && p.default !== undefined) out[k] = p.default;
    else if (p.type === "array") out[k] = [];
    else if (p.type === "boolean") out[k] = false;
    else out[k] = "";
  }
  return out;
}

function humanize(k: string) {
  return k.replace(/([A-Z])/g, " $1").replace(/^./, (c) => c.toUpperCase());
}

export function SchemaForm({
  schema,
  submitting,
  onSubmit,
}: {
  schema: JsonSchema;
  submitting?: boolean;
  onSubmit: (values: Record<string, unknown>) => void;
}) {
  const [values, setValues] = useState(() => initial(schema));

  return (
    <form
      className="space-y-4"
      onSubmit={(e) => { e.preventDefault(); onSubmit(values); }}
    >
      {Object.entries(schema.properties).map(([key, prop]) => {
        const id = `f-${key}`;
        const label = <label htmlFor={id} className="block text-sm font-medium mb-1">{humanize(key)}</label>;
        const v = values[key];

        if (prop.type === "string" && prop.enum) {
          return (
            <div key={key}>
              {label}
              <select
                id={id}
                className="h-9 px-3 rounded-md border bg-white w-full"
                value={String(v ?? "")}
                onChange={(e) => setValues({ ...values, [key]: e.target.value })}
              >
                {prop.enum.map((o) => <option key={o} value={o}>{o}</option>)}
              </select>
            </div>
          );
        }

        if (prop.type === "string") {
          return (
            <div key={key}>
              {label}
              <input
                id={id}
                type={prop.format === "date" ? "date" : "text"}
                className="h-9 px-3 rounded-md border bg-white w-full"
                value={String(v ?? "")}
                onChange={(e) => setValues({ ...values, [key]: e.target.value })}
              />
            </div>
          );
        }

        if (prop.type === "number" || prop.type === "integer") {
          return (
            <div key={key}>
              {label}
              <input
                id={id}
                type="number"
                className="h-9 px-3 rounded-md border bg-white w-full"
                value={v == null ? "" : Number(v)}
                onChange={(e) => setValues({ ...values, [key]: e.target.value === "" ? null : Number(e.target.value) })}
              />
            </div>
          );
        }

        if (prop.type === "array") {
          const selected = new Set(Array.isArray(v) ? (v as string[]) : []);
          const options = prop.items.enum ?? [];
          return (
            <div key={key}>
              {label}
              <div className="flex flex-wrap gap-2">
                {options.map((o) => {
                  const on = selected.has(o);
                  return (
                    <button
                      key={o}
                      type="button"
                      onClick={() => {
                        const next = new Set(selected);
                        if (on) next.delete(o); else next.add(o);
                        setValues({ ...values, [key]: [...next] });
                      }}
                      className={
                        "h-8 px-3 rounded-full border text-sm " +
                        (on ? "bg-zinc-900 text-white border-zinc-900" : "bg-white hover:bg-zinc-50")
                      }
                    >
                      {o}
                    </button>
                  );
                })}
              </div>
            </div>
          );
        }

        if (prop.type === "boolean") {
          return (
            <label key={key} className="flex items-center gap-2">
              <input
                id={id}
                type="checkbox"
                checked={!!v}
                onChange={(e) => setValues({ ...values, [key]: e.target.checked })}
              />
              {humanize(key)}
            </label>
          );
        }

        return null;
      })}
      <Button type="submit" disabled={!!submitting}>{submitting ? "Running…" : "Run"}</Button>
    </form>
  );
}
```

- [ ] **Step 6 (GREEN run):** Tests pass.

- [ ] **Step 7:** Commit.

```bash
git add apps/web/
git commit -m "feat(web): JSON-Schema form renderer (tested)

Refs: report-platform-rad"
```

---

### Task 7.5: Pages — reports list + detail

**Files:**
- Create: `apps/web/src/pages/ReportsPage.tsx`, `apps/web/src/pages/ReportDetailPage.tsx`

- [ ] **Step 1:** Create `ReportsPage.tsx`:

```tsx
import { Link } from "react-router";
import { Card } from "../components/ui/card";
import { Skeleton } from "../components/ui/skeleton";
import { useReports } from "../api/hooks";

export function ReportsPage() {
  const { data, isLoading } = useReports();
  return (
    <div className="space-y-4">
      <h1 className="text-xl font-semibold">Available reports</h1>
      {isLoading ? (
        <div className="grid grid-cols-2 gap-4">{[1,2,3,4].map((i) => <Skeleton key={i} className="h-28" />)}</div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {data?.map((r) => (
            <Link key={r.id} to={`/reports/${r.id}`}>
              <Card className="p-5 h-full hover:border-zinc-400 transition-colors">
                <div className="font-medium">{r.title}</div>
                <div className="text-sm text-zinc-600 mt-1">{r.description}</div>
                <div className="text-xs text-zinc-500 mt-3">Formats: {r.formats.join(", ")}</div>
              </Card>
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}
```

- [ ] **Step 2:** Create `ReportDetailPage.tsx`:

```tsx
import { useNavigate, useParams } from "react-router";
import { Card } from "../components/ui/card";
import { SchemaForm } from "../components/SchemaForm";
import { useCreateRun, useReport } from "../api/hooks";
import { useEffect, useState } from "react";

export function ReportDetailPage() {
  const { id = "" } = useParams();
  const { data, isLoading } = useReport(id);
  const create = useCreateRun(id);
  const nav = useNavigate();
  const [format, setFormat] = useState<string>("");

  useEffect(() => {
    if (data && !format) setFormat(data.formats[0]!);
  }, [data, format]);

  if (isLoading || !data) return <div>Loading…</div>;

  return (
    <div className="space-y-4">
      <h1 className="text-xl font-semibold">{data.title}</h1>
      <p className="text-sm text-zinc-600">{data.description}</p>
      <Card className="p-5 space-y-4">
        <div>
          <label className="block text-sm font-medium mb-1">Format</label>
          <select
            className="h-9 px-3 rounded-md border bg-white"
            value={format}
            onChange={(e) => setFormat(e.target.value)}
          >
            {data.formats.map((f) => <option key={f} value={f}>{f.toUpperCase()}</option>)}
          </select>
        </div>
        <SchemaForm
          schema={data.paramsJsonSchema as never}
          submitting={create.isPending}
          onSubmit={(params) => {
            create.mutate({ params, format: format as "xlsx" | "pdf" }, {
              onSuccess: (res) => nav(`/runs/${res.runId}`),
            });
          }}
        />
      </Card>
    </div>
  );
}
```

- [ ] **Step 3:** Commit.

```bash
git add apps/web/
git commit -m "feat(web): reports list + detail pages

Refs: report-platform-rad"
```

---

### Task 7.6: Pages — runs list + detail (polling)

**Files:**
- Create: `apps/web/src/pages/RunsPage.tsx`, `apps/web/src/pages/RunDetailPage.tsx`

- [ ] **Step 1:** Create `RunsPage.tsx`:

```tsx
import { Link } from "react-router";
import { api } from "../api/client";
import { useRuns } from "../api/hooks";
import { RunStatusBadge } from "../components/RunStatusBadge";
import { Card } from "../components/ui/card";

function fmtDur(start: string | null, end: string | null) {
  if (!start) return "—";
  const endT = end ? new Date(end).getTime() : Date.now();
  const ms = endT - new Date(start).getTime();
  if (ms < 1000) return `${ms} ms`;
  return `${(ms / 1000).toFixed(1)} s`;
}

export function RunsPage() {
  const { data } = useRuns();
  return (
    <div className="space-y-4">
      <h1 className="text-xl font-semibold">Runs</h1>
      <Card className="overflow-hidden">
        <table className="w-full text-sm">
          <thead className="bg-zinc-100 text-zinc-700">
            <tr>
              <th className="p-3 text-left">Report</th>
              <th className="p-3 text-left">Format</th>
              <th className="p-3 text-left">Status</th>
              <th className="p-3 text-left">Started</th>
              <th className="p-3 text-left">Duration</th>
              <th className="p-3 text-left">File</th>
            </tr>
          </thead>
          <tbody>
            {data?.map((r) => (
              <tr key={r.id} className="border-t">
                <td className="p-3"><Link className="hover:underline" to={`/runs/${r.id}`}>{r.reportId}</Link></td>
                <td className="p-3">{r.format.toUpperCase()}</td>
                <td className="p-3"><RunStatusBadge status={r.status} /></td>
                <td className="p-3">{r.startedAt ? new Date(r.startedAt).toLocaleString() : "—"}</td>
                <td className="p-3">{fmtDur(r.startedAt, r.finishedAt)}</td>
                <td className="p-3">
                  {r.status === "succeeded" ? (
                    <a className="text-blue-700 hover:underline" href={api.fileUrl(r.id)}>Download</a>
                  ) : "—"}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>
    </div>
  );
}
```

- [ ] **Step 2:** Create `RunDetailPage.tsx`:

```tsx
import { useParams } from "react-router";
import { api } from "../api/client";
import { useRun } from "../api/hooks";
import { Card } from "../components/ui/card";
import { Progress } from "../components/ui/progress";
import { RunStatusBadge } from "../components/RunStatusBadge";

export function RunDetailPage() {
  const { id = "" } = useParams();
  const { data, isLoading } = useRun(id);
  if (isLoading || !data) return <div>Loading…</div>;

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-3">
        <h1 className="text-xl font-semibold">{data.reportId}</h1>
        <RunStatusBadge status={data.status} />
        <span className="text-zinc-500 text-sm">{data.format.toUpperCase()}</span>
      </div>

      {data.status === "pending" || data.status === "running" ? (
        <Card className="p-5 space-y-3">
          <div className="text-sm text-zinc-600">Running…</div>
          <Progress value={data.progress} />
        </Card>
      ) : data.status === "succeeded" ? (
        <Card className="p-5 space-y-3">
          <div className="text-sm">Done — {data.artifactSize ? (data.artifactSize / 1024).toFixed(1) : "?"} KB</div>
          <a
            className="inline-flex items-center h-9 px-4 rounded-md bg-zinc-900 text-white text-sm"
            href={api.fileUrl(data.id)}
          >
            Download
          </a>
        </Card>
      ) : (
        <Card className="p-5 border-red-300 bg-red-50">
          <div className="text-sm font-medium text-red-900 mb-1">Run failed</div>
          <pre className="text-xs text-red-900 whitespace-pre-wrap">{data.error ?? "(no details)"}</pre>
        </Card>
      )}

      <Card className="p-5">
        <div className="text-sm font-medium mb-2">Parameters</div>
        <pre className="text-xs bg-zinc-50 p-3 rounded border">{JSON.stringify(data.params, null, 2)}</pre>
      </Card>
    </div>
  );
}
```

- [ ] **Step 3:** Commit.

```bash
git add apps/web/
git commit -m "feat(web): runs list + detail with polling

Refs: report-platform-rad"
```

---

# Phase 8 — Docker integration

### Task 8.1: API Dockerfile

**Files:**
- Create: `apps/api/Dockerfile`, `apps/api/.dockerignore`

- [ ] **Step 1:** Create `apps/api/.dockerignore`:

```
node_modules
dist
.env
.env.*
tests
```

- [ ] **Step 2:** Create `apps/api/Dockerfile`. We use `npm ci` against a committed `package-lock.json` for reproducibility:

```dockerfile
FROM node:20-alpine AS base
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --ignore-scripts
COPY tsconfig.json tsconfig.build.json ./
COPY src ./src
RUN npm run build

FROM node:20-alpine AS runtime
WORKDIR /app
ENV NODE_ENV=production
COPY --from=base /app/package.json /app/package-lock.json ./
COPY --from=base /app/node_modules ./node_modules
COPY --from=base /app/dist ./dist
EXPOSE 4000
CMD ["node", "--enable-source-maps", "dist/server.js"]
```

Ensure `apps/api/package-lock.json` is committed before building (each `npm install` during earlier phases writes it; make sure `apps/api/.gitignore` does NOT list `package-lock.json`).

- [ ] **Step 3:** Commit.

```bash
git add apps/api/
git commit -m "chore(api): Dockerfile (multi-stage)

Refs: report-platform-rad"
```

---

### Task 8.2: Web Dockerfile

**Files:**
- Create: `apps/web/Dockerfile`, `apps/web/.dockerignore`, `apps/web/nginx.conf`

- [ ] **Step 1:** Create `apps/web/.dockerignore`:

```
node_modules
dist
```

- [ ] **Step 2:** Create `apps/web/nginx.conf`:

```nginx
server {
  listen 80;
  root /usr/share/nginx/html;
  index index.html;
  location / {
    try_files $uri /index.html;
  }
}
```

- [ ] **Step 3:** Create `apps/web/Dockerfile` using `npm ci` + committed `package-lock.json`:

```dockerfile
FROM node:20-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --ignore-scripts
COPY . .
ARG VITE_API_URL=http://localhost:4000
ENV VITE_API_URL=$VITE_API_URL
RUN npm run build

FROM nginx:alpine AS runtime
COPY --from=build /app/dist /usr/share/nginx/html
COPY nginx.conf /etc/nginx/conf.d/default.conf
EXPOSE 80
```

- [ ] **Step 4:** Commit.

```bash
git add apps/web/
git commit -m "chore(web): Dockerfile (nginx static)

Refs: report-platform-rad"
```

---

### Task 8.3: Extend docker-compose with api, worker, web

**Files:**
- Modify: `docker-compose.yml`

- [ ] **Step 1:** Add `api`, `worker`, `web` services and their env:

```yaml
  api:
    build:
      context: ./apps/api
    environment:
      NODE_ENV: production
      PORT: "4000"
      LOG_LEVEL: info
      DATABASE_URL: postgres://report:report@postgres:5432/report
      REDIS_URL: redis://redis:6379
      S3_ENDPOINT: http://minio:9000
      S3_REGION: us-east-1
      S3_BUCKET: reports
      S3_ACCESS_KEY: minio
      S3_SECRET_KEY: minio12345
      S3_FORCE_PATH_STYLE: "true"
      FRANKFURTER_URL: https://api.frankfurter.app
    depends_on:
      postgres:   { condition: service_healthy }
      redis:      { condition: service_healthy }
      minio-init: { condition: service_completed_successfully }
    ports:
      - "4000:4000"
    healthcheck:
      test: ["CMD", "wget", "-qO-", "http://localhost:4000/healthz"]
      interval: 3s
      timeout: 3s
      retries: 20

  worker:
    build:
      context: ./apps/api
    command: ["node", "--enable-source-maps", "dist/worker.js"]
    environment:
      NODE_ENV: production
      LOG_LEVEL: info
      DATABASE_URL: postgres://report:report@postgres:5432/report
      REDIS_URL: redis://redis:6379
      S3_ENDPOINT: http://minio:9000
      S3_REGION: us-east-1
      S3_BUCKET: reports
      S3_ACCESS_KEY: minio
      S3_SECRET_KEY: minio12345
      S3_FORCE_PATH_STYLE: "true"
      FRANKFURTER_URL: https://api.frankfurter.app
      PORT: "4000"
    depends_on:
      postgres:   { condition: service_healthy }
      redis:      { condition: service_healthy }
      minio-init: { condition: service_completed_successfully }

  web:
    build:
      context: ./apps/web
      args:
        VITE_API_URL: http://localhost:4000
    depends_on:
      api: { condition: service_healthy }
    ports:
      - "5173:80"
```

- [ ] **Step 2:** Full boot.

```bash
docker compose down -v
docker compose up -d --build
sleep 10
docker compose ps
curl -sS http://localhost:4000/healthz
curl -sS -o /dev/null -w "%{http_code}\n" http://localhost:5173
```

Expected: all services up; `{"api":"ok",...}`; web returns 200.

- [ ] **Step 3:** Commit.

```bash
git add docker-compose.yml
git commit -m "chore(infra): compose api + worker + web

Refs: report-platform-rad"
```

---

# Phase 9 — Integration test and docs

### Task 9.1: Integration test — sales summary happy path

**Files:**
- Create: `apps/api/tests/integration/run-sales-summary.test.ts`

The integration test assumes `docker compose up` has been run. It does not boot containers itself (spec decision).

- [ ] **Step 1:** Create:

```ts
import { describe, it, expect } from "vitest";
import ExcelJS from "exceljs";

const API = process.env.API_URL ?? "http://localhost:4000";

async function sleep(ms: number) { return new Promise((r) => setTimeout(r, ms)); }

async function waitForSuccess(runId: string, timeoutMs = 20_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const r = await fetch(`${API}/runs/${runId}`).then((res) => res.json());
    if (r.status === "succeeded") return r;
    if (r.status === "failed") throw new Error(`run failed: ${r.error}`);
    await sleep(300);
  }
  throw new Error("timeout waiting for run");
}

describe("integration: sales summary", () => {
  it("runs end-to-end and produces a readable XLSX", async () => {
    const create = await fetch(`${API}/reports/sales-summary/runs`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        format: "xlsx",
        params: {
          from: "2026-01-01",
          to: new Date(Date.now() + 86400_000).toISOString().slice(0, 10),
          groupBy: "month",
          currency: "USD",
        },
      }),
    });
    expect([200, 202]).toContain(create.status);
    const { runId } = await create.json();

    const done = await waitForSuccess(runId);
    expect(done.artifactKey).toBeTruthy();

    const file = await fetch(`${API}/runs/${runId}/file`);
    expect(file.status).toBe(200);
    const buf = Buffer.from(await file.arrayBuffer());
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buf);
    const sheet = wb.worksheets[0]!;
    expect(sheet.rowCount).toBeGreaterThan(4);
  });
});
```

- [ ] **Step 2:** Boot compose; run.

```bash
docker compose up -d
cd apps/api && API_URL=http://localhost:4000 npx vitest run tests/integration
```

Expected: passes.

- [ ] **Step 3:** Commit.

```bash
git add apps/api/
git commit -m "test(api): integration test for sales-summary happy path

Refs: report-platform-rad"
```

---

### Task 9.2: ARCHITECTURE.md

**Files:**
- Create: `ARCHITECTURE.md`

- [ ] **Step 1:** Write `ARCHITECTURE.md`. Sections (mirrors the spec but audience is a reviewer, not an implementer):

```md
# ARCHITECTURE

## 1. Components and data flow
<ASCII or Mermaid diagram of API / worker / Redis / Postgres / MinIO / Web,
plus a walk-through of "user clicks Run" → artifact in MinIO → Download.>

## 2. How to add a new report
<Verbatim from the spec's §11, one-file walkthrough with the template.>

## 3. Key decisions and alternatives
<Fastify vs Nest; BullMQ vs pg-boss; MinIO vs disk; Drizzle vs Prisma;
Polling vs SSE; auto-form vs hand-forms; ReportRows common shape;
shared code / separate procs; no auth in prototype; no migrations tool.>
For each: what we picked, what we considered, why we picked this, and
what would change the answer.

## 4. Out of scope / intentional stubs
<Auth, retries, webhooks, caching, artifact lifecycle, observability,
frontend tests, rate limiting, cancellation UI. For each: where the
seam lives in the code, what a real implementation looks like.>

## 5. What we'd add for production
<Auth/multi-tenancy, migrations framework, metrics + traces, scheduling,
parameter presets, streaming formatters, horizontal scaling, cancellation UI,
result caching.>

## 6. Testing philosophy
<TDD on the registry + idempotency + formatters. Integration on one happy
path. No frontend tests in the prototype (rationale).>

## 7. Presentation appendix
<Three-minute tour for the defense: open src/reports/definitions/sales-summary.report.ts,
show the registry, show how the frontend renders a form from the schema, show the
worker queue + progress, show the artifact in MinIO, show /docs OpenAPI.>
```

- [ ] **Step 2:** Commit.

```bash
git add ARCHITECTURE.md
git commit -m "docs: ARCHITECTURE.md

Refs: report-platform-rad"
```

---

### Task 9.3: Finalize README

**Files:**
- Modify: `README.md`

- [ ] **Step 1:** Expand README:

```md
# Report Platform (prototype)

Async report platform: two reports demonstrating the paths for internal DB
sources and external HTTP sources, XLSX + PDF formatters, BullMQ queue,
MinIO artifact store.

## Prerequisites
- Docker + Docker Compose
- (Dev-only) Node 20+

## Quick start
```
docker compose up --build
```
- Web: http://localhost:5173
- API: http://localhost:4000 (OpenAPI UI at /docs)
- MinIO console: http://localhost:9001  (minio / minio12345)
- Postgres: localhost:5432 (report / report / report)

## Adding a new report
See ARCHITECTURE.md §2.

## Running tests
Unit (API): `cd apps/api && npm test`
Unit (Web): `cd apps/web && npx vitest run`
Integration: boot compose, then `cd apps/api && npx vitest run tests/integration`

## Development outside compose
- Start infra: `docker compose up -d postgres redis minio minio-init`
- API:    `cd apps/api && cp .env.example .env && npm run dev`
- Worker: `cd apps/api && npm run dev:worker`
- Web:    `cd apps/web && npm run dev`
```

- [ ] **Step 2:** Commit.

```bash
git add README.md
git commit -m "docs: finalize README

Refs: report-platform-rad"
```

---

# Verification checklist (final)

- [ ] `docker compose up --build` boots the whole stack cleanly from empty state.
- [ ] `curl http://localhost:4000/healthz` returns `{"api":"ok",...}`.
- [ ] `curl http://localhost:4000/reports` returns two reports.
- [ ] Submitting a sales-summary run through the UI completes and downloads an XLSX.
- [ ] Submitting a sales-summary run with `format=pdf` produces a PDF.
- [ ] Submitting an fx-rates run downloads an XLSX with rates.
- [ ] Hitting the same submit twice within 5 minutes reuses the run.
- [ ] Unit tests (`apps/api`) pass.
- [ ] Unit tests (`apps/web`) pass.
- [ ] Integration test passes against the running compose stack.
- [ ] All commits present in `git log --oneline`.
- [ ] ARCHITECTURE.md covers all four required sections (architecture, add-a-report, decisions, out-of-scope).
