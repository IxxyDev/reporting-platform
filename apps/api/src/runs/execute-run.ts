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
        db.update(schema.runs)
          .set({ progress: clamped })
          .where(eq(schema.runs.id, payload.runId))
          .catch((err) => log.warn({ err, pct: clamped }, "progress update failed"));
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
  for await (const c of s) {
    if (Buffer.isBuffer(c)) chunks.push(c);
    else if (typeof c === "string") chunks.push(Buffer.from(c));
    else chunks.push(Buffer.from(c as Uint8Array));
  }
  return Buffer.concat(chunks);
}
