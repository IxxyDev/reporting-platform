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
