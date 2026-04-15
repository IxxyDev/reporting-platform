import type { z } from "zod";
import type { Logger } from "pino";

export const REPORT_FORMATS = ["xlsx", "pdf"] as const;
export type ReportFormat = (typeof REPORT_FORMATS)[number];

export type ReportColumnType = "string" | "number" | "date" | "currency";

export interface ReportColumn {
  key: string;
  label: string;
  type: ReportColumnType;
  currency?: string;
}

export interface ReportChart {
  kind: "bar" | "line";
  title: string;
  xKey: string;
  yKey: string;
}

export interface ReportRows {
  columns: ReportColumn[];
  rows: Array<Record<string, string | number | Date | null>>;
  charts?: ReportChart[];
  meta?: { title: string; generatedAt: Date; filters: Record<string, unknown> };
}

export interface ReportRunContext {
  runId: string;
  logger: Logger;
  progress(pct: number): void;
  signal: AbortSignal;
}

export interface ReportDefinitionMeta {
  id: string;
  title: string;
  description: string;
  formats: ReportFormat[];
  paramsJsonSchema: Record<string, unknown>;
}

// paramsSchema must accept arbitrary input (unknown) and parse to P.
// Widening the input side keeps the contract honest when authors use
// .default() / .transform() — Zod's input and output types diverge there,
// and narrowing input to P would force ugly casts in every report file.
export interface ReportDefinition<P = unknown> extends ReportDefinitionMeta {
  paramsSchema: z.ZodType<P, z.ZodTypeDef, unknown>;
  execute(input: { params: P; ctx: ReportRunContext }): Promise<ReportRows>;
}
