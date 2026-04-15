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
const PG_UNIQUE_VIOLATION = "23505";

function isUniqueViolation(e: unknown): boolean {
  return (
    typeof e === "object" &&
    e !== null &&
    "code" in e &&
    (e as { code: unknown }).code === PG_UNIQUE_VIOLATION
  );
}

async function findRecent(key: string, cutoff: Date): Promise<{ id: string } | null> {
  const rows = await db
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
  return rows[0] ?? null;
}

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

  const existing = await findRecent(key, cutoff);
  if (existing) return { runId: existing.id, reused: true };

  // Concurrent-duplicate guard: the partial unique index on idempotency_key
  // WHERE status IN ('pending','running') rejects a second insert while a
  // run for the same key is in-flight. On conflict we re-select and return
  // the winning row. This closes the TOCTOU gap between findRecent and
  // insert that pure application-level dedup leaves open.
  let row: { id: string } | undefined;
  try {
    [row] = await db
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
  } catch (e) {
    if (!isUniqueViolation(e)) throw e;
    const winner = await findRecent(key, cutoff);
    if (!winner) throw new Error("idempotency conflict but no matching row");
    return { runId: winner.id, reused: true };
  }

  if (!row) throw new Error("failed to insert run");

  await enqueueRunJob({
    runId: row.id,
    reportId: input.reportId,
    format: input.format,
    params: parsed.data as Record<string, unknown>,
  });

  return { runId: row.id, reused: false };
}
