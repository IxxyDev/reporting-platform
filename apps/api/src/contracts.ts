import { z } from "zod";
import { REPORT_FORMATS } from "./reports/types.js";

export const ReportFormatEnum = z.enum(REPORT_FORMATS);

export const ReportMetaOut = z.object({
  id: z.string(),
  title: z.string(),
  description: z.string(),
  formats: z.array(ReportFormatEnum),
  paramsJsonSchema: z.record(z.any()),
});

export const CreateRunIn = z.object({
  params: z.record(z.any()),
  format: ReportFormatEnum,
});

export const CreateRunOut = z.object({
  runId: z.string().uuid(),
});

export const RunSummary = z.object({
  id: z.string().uuid(),
  reportId: z.string(),
  format: ReportFormatEnum,
  status: z.enum(["pending", "running", "succeeded", "failed", "cancelled"]),
  progress: z.number().min(0).max(100),
  createdAt: z.string(),
  startedAt: z.string().nullable(),
  finishedAt: z.string().nullable(),
});

export const RunDetail = RunSummary.extend({
  params: z.record(z.any()),
  error: z.string().nullable(),
  artifactKey: z.string().nullable(),
  artifactSize: z.number().nullable(),
  artifactMime: z.string().nullable(),
});
