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
