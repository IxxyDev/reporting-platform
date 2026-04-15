import { describe, it, expect } from "vitest";
import ExcelJS from "exceljs";

const API = process.env.API_URL ?? "http://localhost:4000";

async function sleep(ms: number) {
  return new Promise((r) => setTimeout(r, ms));
}

interface RunView {
  status: string;
  error?: string | null;
  artifactKey?: string | null;
}

async function waitForSuccess(runId: string, timeoutMs = 20_000): Promise<RunView> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const res = await fetch(`${API}/runs/${runId}`);
    const r = (await res.json()) as RunView;
    if (r.status === "succeeded") return r;
    if (r.status === "failed") throw new Error(`run failed: ${r.error ?? ""}`);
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
          to: new Date(Date.now() + 86_400_000).toISOString().slice(0, 10),
          groupBy: "month",
          currency: "USD",
        },
      }),
    });
    expect([200, 202]).toContain(create.status);
    const { runId } = (await create.json()) as { runId: string };

    const done = await waitForSuccess(runId);
    expect(done.artifactKey).toBeTruthy();

    const file = await fetch(`${API}/runs/${runId}/file`);
    expect(file.status).toBe(200);
    const buf = Buffer.from(await file.arrayBuffer());
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buf as unknown as Parameters<typeof wb.xlsx.load>[0]);
    const sheet = wb.worksheets[0]!;
    expect(sheet.rowCount).toBeGreaterThan(4);
  });
});
