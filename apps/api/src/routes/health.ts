import type { FastifyInstance } from "fastify";
import { z } from "zod";

export async function healthRoutes(app: FastifyInstance) {
  app.get(
    "/healthz",
    {
      schema: {
        response: {
          200: z.object({
            api: z.literal("ok"),
            version: z.string(),
          }),
        },
      },
    },
    async () => ({ api: "ok" as const, version: process.env.npm_package_version ?? "dev" }),
  );
}
