# Report Platform — Architecture Review

## 1. Глобальная архитектура

### Системные компоненты

```mermaid
graph TB
    subgraph Browser ["🖥 Браузер"]
        WEB["Web SPA<br/><small>React 19 · Vite · TanStack Query<br/>Tailwind v4 · shadcn</small>"]
    end

    subgraph Compose ["docker compose · 6 сервисов"]
        subgraph App ["Application layer · один Docker-образ"]
            API["API<br/><small>Fastify 5 · Zod<br/>OpenAPI · presign</small>"]
            WORKER["Worker<br/><small>BullMQ consumer<br/>concurrency: 2</small>"]
        end

        subgraph Data ["Data layer"]
            PG["PostgreSQL 16<br/><small>runs · products · orders<br/>idempotency index</small>"]
            REDIS["Redis 7<br/><small>BullMQ jobs<br/>retries · progress</small>"]
            MINIO["MinIO<br/><small>S3 API · presigned GET<br/>bucket: reports</small>"]
        end
    end

    WEB -- "HTTP / JSON" --> API
    API -- "INSERT run row" --> PG
    API -- "enqueue job" --> REDIS
    REDIS -- "consume job" --> WORKER
    WORKER -- "read data" --> PG
    WORKER -- "PUT artifact" --> MINIO
    WORKER -- "UPDATE status" --> PG
    API -- "presign GET URL" --> MINIO
    WEB -. "302 → presigned URL" .-> MINIO

    style App fill:#e8f4fd,stroke:#2196F3
    style Data fill:#f3e5f5,stroke:#9C27B0
    style Browser fill:#e8f5e9,stroke:#4CAF50
```

### Потоки данных

```mermaid
sequenceDiagram
    participant U as Пользователь
    participant W as Web SPA
    participant A as API (Fastify)
    participant R as Redis (BullMQ)
    participant WK as Worker
    participant PG as PostgreSQL
    participant S3 as MinIO

    U->>W: Открывает /reports/sales-summary
    W->>A: GET /reports/sales-summary
    A-->>W: { paramsJsonSchema, formats, ... }
    Note over W: SchemaForm рендерит<br/>форму из JSON Schema

    U->>W: Заполняет форму, нажимает Run
    W->>A: POST /reports/sales-summary/runs<br/>{ format: "xlsx", params: {...} }

    A->>A: Zod-валидация params
    A->>A: SHA256(reportId + format + canonical(params))
    A->>PG: SELECT run WHERE idempotency_key = ? AND created_at > now()-5min
    alt Дубликат в окне
        PG-->>A: existing run
        A-->>W: 200 { runId, reused: true }
    else Новый запуск
        A->>PG: INSERT run (status: pending)
        A->>R: enqueue job { runId, reportId, format, params }
        A-->>W: 202 { runId }
    end

    loop Polling каждые 1.5 сек
        W->>A: GET /runs/:id
        A->>PG: SELECT status, progress
        A-->>W: { status, progress }
    end

    R->>WK: dequeue job
    WK->>PG: UPDATE status → running
    WK->>PG: SELECT data (sources)
    Note over WK: report.execute() → ReportRows
    Note over WK: formatter.encode() → Buffer
    WK->>S3: PUT runs/{id}/report.xlsx
    WK->>PG: UPDATE status → succeeded, artifactKey

    W->>A: GET /runs/:id → status: succeeded
    U->>W: Нажимает Download
    W->>A: GET /runs/:id/file
    A->>S3: presign GET (300 сек)
    A-->>W: 302 → presigned URL
    W->>S3: GET artifact
    S3-->>U: 📄 файл
```

### Добавление нового отчёта — один файл

```mermaid
graph LR
    DEV["Разработчик"] --> FILE["Создаёт .report.ts<br/><small>Zod params + execute()</small>"]
    FILE --> BOOT["Добавляет import<br/>в bootstrap.ts"]
    BOOT --> DONE["Готово"]

    DONE --> AUTO1["✓ Форма на UI<br/><small>из JSON Schema</small>"]
    DONE --> AUTO2["✓ API endpoint<br/><small>валидация + OpenAPI</small>"]
    DONE --> AUTO3["✓ Генерация + скачивание<br/><small>через worker pipeline</small>"]

    style DEV fill:#fff3e0,stroke:#FF9800
    style DONE fill:#e8f5e9,stroke:#4CAF50
```

---

## 2. Принятые решения

### Карта решений

```mermaid
mindmap
  root((Report<br/>Platform))
    Framework
      ✅ Fastify + Zod
      ❌ NestJS
      ❌ Express
      ❌ Hono
    Queue
      ✅ BullMQ + Redis
      ❌ pg-boss
      ❌ RabbitMQ
      ❌ Kafka
    Storage
      ✅ MinIO / S3 API
      ❌ Mounted volume
      ❌ API proxy
    ORM
      ✅ Drizzle
      ❌ Prisma
      ❌ Kysely
      ❌ Raw pg
    Форма
      ✅ JSON Schema auto-form
      ❌ Форма на каждый отчёт
      ❌ rjsf/core
    Realtime
      ✅ Polling 1.5s
      ❌ SSE
      ❌ WebSocket
    Format seam
      ✅ ReportRows
      ❌ Per-formatter API
```

### Детали решений

| # | Решение | Альтернативы | Почему выбрали | Когда бы изменили |
|---|---------|-------------|----------------|-------------------|
| 1 | **Fastify + Zod** | NestJS, Express, Hono | `ZodTypeProvider` = одна Zod-схема для валидации, типов и OpenAPI. Без дублирования DTO. NestJS — избыточная церемония DI/модулей для этого масштаба. Express — ручной OpenAPI. | Команда уже на NestJS с переиспользуемыми модулями |
| 2 | **BullMQ + Redis** | pg-boss, RabbitMQ, Kafka | De-facto очередь для Node: прогресс, ретраи, backoff из коробки. Redis и так нужен для кэшей источников → двойная отдача. pg-boss слабее в прогресс-трекинге. Kafka/Rabbit — overkill. | Fanout на множество консьюмеров (Kafka) или оркестрация workflow (Temporal) |
| 3 | **MinIO (S3 API)** | volume + static, прокси через API | Артефакты должны пережить перезапуск контейнеров. Браузер скачивает напрямую (presigned URL), без data-plane через API. Код портабелен на AWS S3 / GCS / R2 без изменений. | On-prem без object storage → локальный диск с тем же интерфейсом `putArtifact`/`presignGet` |
| 4 | **Два S3-клиента** (internal + public) | Один клиент + URL rewrite | Подпись S3 покрывает hostname. Worker пишет на `minio:9000` (внутренний DNS compose), браузер идёт на `localhost:9000`. Перезапись URL после подписи невозможна. Два клиента — зеркало прода (internal storage + public CDN). | — |
| 5 | **Drizzle ORM** | Prisma, Kysely, raw pg | Типобезопасность в compile-time, без codegen, SQL-запросы читаемы. Prisma требует отдельный schema DSL + codegen шаг. Raw pg теряет типы. | Команда с Prisma-инфраструктурой |
| 6 | **Polling 1.5s** | SSE, WebSocket | Переживает любой reverse-proxy. Тривиально дебажить. Стоимость ~0 при коротких runs. SSE — 30-минутная миграция, если нужен sub-second; хук `useRun` уже изолирован. | Runs > минут И много параллельных зрителей |
| 7 | **JSON Schema → auto-form** | Ручная форма per report, `@rjsf/core` | Главный win для «отчёт за день»: добавление отчёта — только backend. Фронт не трогается. `rjsf` = 60KB gzip + стили конфликтуют с Tailwind. Свой рендерер = 180 LOC, ровно нужный subset. | Нужен rich UX per report (drag-drop, вложенные формы) |
| 8 | **Explicit bootstrap** | `import.meta.glob` (Vite) | `import.meta.glob` — Vite-only, в Node ESM нет. Не добавляли build-шаг серверу ради автоматической регистрации. Одна строка в `bootstrap.ts` — нулевая магия, понятная при ревью. | — |
| 9 | **ReportRows как seam** | Per-formatter native APIs | Авторы отчётов не знают про ExcelJS/PDFKit. Форматтеры не знают про SQL. Замена форматтера — механическая. Добавление CSV — один файл с `encode(rows): Buffer`. | — |
| 10 | **Без auth** | Fake `x-user-id`, JWT заглушка | Фейковый заголовок — ложь, которая вводит в заблуждение. Документируем seam: `preHandler` в `server.ts`, фильтрация в `listRuns`. | Продакшен |
| 11 | **Без миграций** | drizzle-kit, Flyway | Один `init.sql` для прототипа. `drizzle-kit` — механическое добавление. Схема как SQL читаема ревьюером напрямую. | Продакшен (CI-gate: schema ≠ live DB → deploy blocked) |
| 12 | **DB-level guard идемпотентности** | Только SELECT-then-INSERT | Partial unique index `WHERE status IN ('pending','running')` закрывает TOCTOU race между SELECT и INSERT. При конфликте — catch `23505` → re-SELECT. Завершённые runs выпадают из индекса → повторный запуск возможен. | — |

---

## 3. Что не сделали и почему

| Модуль | Seam (где подключается) | Причина пропуска |
|--------|------------------------|------------------|
| Auth + multi-tenancy | `server.ts` preHandler → `read-run.ts` WHERE | Прототип, fake auth хуже чем нет auth |
| Миграции БД | `drizzle-kit generate && push` в CI | Один schema, нет live-данных для миграции |
| Метрики + трейсы | `prom-client` в `server.ts`, OTel spans в `execute-run.ts` | Нет инфры для визуализации (Grafana/Jaeger) |
| Scheduled reports | cron-row → `enqueueRunJob` | Pipeline не меняется, только trigger |
| Отмена run из UI | `DELETE /runs/:id`, `ctx.signal` уже протянут до источников | UX для long-running cancel требует отдельного дизайна |
| Result caching | Перед `createRun()`, ключ `(reportId, canonical(params))` с TTL | Идемпотентность ≠ кеш; TTL per-report не нужен для демо |
| Streaming formatters | `Formatter.encode()` → `Readable`, stream в MinIO | Нужно при > 500K строк; текущие отчёты — сотни строк |
| Webhook-нотификации | `runs/notifier.ts` в конце `executeRun` | Один await, но нет потребителя |
| Rate limiting | `@fastify/rate-limit` preHandler | Нет auth → нет identity для rate limit |

---

## 4. Стек технологий

```mermaid
graph LR
    subgraph Backend
        TS["TypeScript<br/>strict mode"]
        FAST["Fastify 5"]
        ZOD["Zod 3"]
        DRIZZLE["Drizzle ORM"]
        BULL["BullMQ"]
        EXCEL["ExcelJS"]
        PDF["PDFKit"]
        PINO["Pino"]
    end

    subgraph Frontend
        REACT["React 19"]
        VITE["Vite 8"]
        TQ["TanStack Query"]
        TW["Tailwind v4"]
        SHAD["shadcn/ui"]
        RR["React Router 7"]
    end

    subgraph Infra
        PG["PostgreSQL 16"]
        RED["Redis 7"]
        MIN["MinIO (S3)"]
        DC["Docker Compose"]
    end

    style Backend fill:#e3f2fd,stroke:#1976D2
    style Frontend fill:#e8f5e9,stroke:#388E3C
    style Infra fill:#fce4ec,stroke:#C62828
```
