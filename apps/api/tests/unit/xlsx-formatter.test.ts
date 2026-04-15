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
    // ExcelJS's bundled types use legacy non-generic Buffer; @types/node v20 uses
    // Buffer<ArrayBufferLike>. The runtime value is identical — cast to bridge.
    await wb.xlsx.load(buf as unknown as Parameters<typeof wb.xlsx.load>[0]);
    const sheet = wb.worksheets[0]!;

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
    await wb.xlsx.load(buf as unknown as Parameters<typeof wb.xlsx.load>[0]);
    const sheet = wb.worksheets[0]!;
    const cell = sheet.getRow(5).getCell(2);
    expect(cell.numFmt).toMatch(/USD/);
  });
});
