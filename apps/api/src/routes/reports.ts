import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { z } from "zod";
import { registry } from "../reports/registry.js";
import { ReportMetaOut } from "../contracts.js";

export const reportsRoutes: FastifyPluginAsyncZod = async (app) => {
  app.get("/reports", {
    schema: { response: { 200: z.array(ReportMetaOut) } },
  }, async () => registry.list());

  app.get("/reports/:id", {
    schema: {
      params: z.object({ id: z.string() }),
      response: { 200: ReportMetaOut, 404: z.object({ error: z.string() }) },
    },
  }, async (req, reply) => {
    const def = registry.get(req.params.id);
    if (!def) return reply.code(404).send({ error: "report not found" });
    const { paramsSchema: _ps, execute: _ex, ...meta } = def;
    return meta;
  });
};
