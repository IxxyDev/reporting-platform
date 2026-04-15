import type { Formatter } from "./types.js";
import type { ReportFormat } from "../reports/types.js";

const formatters = new Map<ReportFormat, Formatter>();

export function registerFormatter(f: Formatter): void {
  if (formatters.has(f.format)) {
    throw new Error(`Formatter for ${f.format} already registered`);
  }
  formatters.set(f.format, f);
}

export function getFormatter(format: ReportFormat): Formatter {
  const f = formatters.get(format);
  if (!f) throw new Error(`No formatter registered for ${format}`);
  return f;
}
