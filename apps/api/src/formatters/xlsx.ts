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
