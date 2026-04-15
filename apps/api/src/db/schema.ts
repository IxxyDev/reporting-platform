import { pgTable, text, timestamp, integer, bigint, uuid, jsonb } from "drizzle-orm/pg-core";

export const products = pgTable("products", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  category: text("category").notNull(),
  priceCents: integer("price_cents").notNull(),
  currency: text("currency").notNull().default("USD"),
});

export const orders = pgTable("orders", {
  id: uuid("id").primaryKey().defaultRandom(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  productId: uuid("product_id").notNull().references(() => products.id),
  quantity: integer("quantity").notNull(),
  customerRegion: text("customer_region").notNull(),
});

export type RunStatus = "pending" | "running" | "succeeded" | "failed" | "cancelled";

export const runs = pgTable("runs", {
  id: uuid("id").primaryKey().defaultRandom(),
  reportId: text("report_id").notNull(),
  format: text("format").notNull(),
  status: text("status").$type<RunStatus>().notNull(),
  params: jsonb("params").$type<Record<string, unknown>>().notNull(),
  idempotencyKey: text("idempotency_key").notNull(),
  progress: integer("progress").notNull().default(0),
  startedAt: timestamp("started_at", { withTimezone: true }),
  finishedAt: timestamp("finished_at", { withTimezone: true }),
  error: text("error"),
  artifactKey: text("artifact_key"),
  artifactSize: bigint("artifact_size", { mode: "number" }),
  artifactMime: text("artifact_mime"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export type RunRow = typeof runs.$inferSelect;
export type RunInsert = typeof runs.$inferInsert;
