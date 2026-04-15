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
