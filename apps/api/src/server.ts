import Fastify, { type FastifyInstance } from "fastify";
import cors from "@fastify/cors";
import { serializerCompiler, validatorCompiler, ZodTypeProvider } from "fastify-type-provider-zod";
import { config } from "./config.js";
import { logger } from "./logger.js";
import { healthRoutes } from "./routes/health.js";
import { reportsRoutes } from "./routes/reports.js";
import { runsRoutes } from "./routes/runs.js";
import { registerOpenapi } from "./openapi.js";
import { bootstrapReports } from "./reports/bootstrap.js";
import "./formatters/register.js";

export async function buildApp() {
  bootstrapReports();
  const app = Fastify({ loggerInstance: logger }).withTypeProvider<ZodTypeProvider>();
  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);

  await app.register(cors, { origin: true });
  await registerOpenapi(app as unknown as FastifyInstance);
  await app.register(healthRoutes);
  await app.register(reportsRoutes);
  await app.register(runsRoutes);
  return app;
}

async function main() {
  const app = await buildApp();
  await app.listen({ port: config.port, host: "0.0.0.0" });
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((err) => {
    logger.fatal(err, "api failed to start");
    process.exit(1);
  });
}
