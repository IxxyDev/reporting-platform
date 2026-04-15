import type { Readable } from "node:stream";
import type { ReportFormat, ReportRows } from "../reports/types.js";

export interface Formatter {
  format: ReportFormat;
  mime: string;
  extension: string;
  encode(rows: ReportRows): Promise<Buffer | Readable>;
}
