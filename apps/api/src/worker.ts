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
