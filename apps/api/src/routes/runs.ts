import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { z } from "zod";
import {
  createRun,
  ReportNotFoundError,
  UnsupportedFormatError,
  InvalidParamsError,
} from "../runs/create-run.js";
import { getRun, listRuns } from "../runs/read-run.js";
import { presignGet } from "../storage/s3.js";
import { CreateRunIn, CreateRunOut, RunDetail, RunSummary } from "../contracts.js";

function toSummary(r: Awaited<ReturnType<typeof getRun>>) {
  if (!r) return null;
  return {
    id: r.id,
    reportId: r.reportId,
    format: r.format as "xlsx" | "pdf",
    status: r.status as "pending" | "running" | "succeeded" | "failed" | "cancelled",
    progress: r.progress,
    createdAt: r.createdAt.toISOString(),
    startedAt: r.startedAt?.toISOString() ?? null,
    finishedAt: r.finishedAt?.toISOString() ?? null,
  };
}

function toDetail(r: NonNullable<Awaited<ReturnType<typeof getRun>>>) {
  return {
    ...toSummary(r)!,
    params: r.params,
    error: r.error,
    artifactKey: r.artifactKey,
    artifactSize: r.artifactSize ?? null,
    artifactMime: r.artifactMime,
  };
}

export const runsRoutes: FastifyPluginAsyncZod = async (app) => {
  app.post("/reports/:id/runs", {
    schema: {
      params: z.object({ id: z.string() }),
      body: CreateRunIn,
      response: {
        200: CreateRunOut,
        202: CreateRunOut,
        404: z.object({ error: z.string() }),
        422: z.object({ error: z.string(), issues: z.any().optional() }),
      },
    },
  }, async (req, reply) => {
    try {
      const { runId, reused } = await createRun({
        reportId: req.params.id,
        format: req.body.format,
        params: req.body.params,
      });
      return reply.code(reused ? 200 : 202).send({ runId });
    } catch (e) {
      if (e instanceof ReportNotFoundError) return reply.code(404).send({ error: "report not found" });
      if (e instanceof UnsupportedFormatError) return reply.code(422).send({ error: "unsupported format" });
      if (e instanceof InvalidParamsError) return reply.code(422).send({ error: "invalid params", issues: e.issues });
      throw e;
    }
  });

  app.get("/runs", {
    schema: {
      querystring: z.object({
        reportId: z.string().optional(),
        status: z.string().optional(),
        limit: z.coerce.number().min(1).max(200).optional(),
      }),
      response: { 200: z.array(RunSummary) },
    },
  }, async (req) => {
    const { reportId, status, limit } = req.query;
    const filters: { reportId?: string; status?: string; limit?: number } = {};
    if (reportId !== undefined) filters.reportId = reportId;
    if (status !== undefined) filters.status = status;
    if (limit !== undefined) filters.limit = limit;
    const list = await listRuns(filters);
    return list.map((r) => toSummary(r)!);
  });

  app.get("/runs/:id", {
    schema: {
      params: z.object({ id: z.string().uuid() }),
      response: { 200: RunDetail, 404: z.object({ error: z.string() }) },
    },
  }, async (req, reply) => {
    const r = await getRun(req.params.id);
    if (!r) return reply.code(404).send({ error: "run not found" });
    return toDetail(r);
  });

  app.get("/runs/:id/file", {
    schema: {
      params: z.object({ id: z.string().uuid() }),
      response: { 302: z.any(), 404: z.object({ error: z.string() }), 409: z.object({ error: z.string() }) },
    },
  }, async (req, reply) => {
    const r = await getRun(req.params.id);
    if (!r) return reply.code(404).send({ error: "run not found" });
    if (r.status !== "succeeded" || !r.artifactKey) {
      return reply.code(409).send({ error: `run is ${r.status}` });
    }
    const url = await presignGet(r.artifactKey, 300);
    return reply.redirect(url, 302);
  });
};
