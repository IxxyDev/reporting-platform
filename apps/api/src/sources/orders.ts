import { and, gte, lt, sql } from "drizzle-orm";
import { db, schema } from "../db/client.js";

export type SalesGroupBy = "day" | "week" | "month";

export interface SalesSummaryRow {
  period: Date;
  category: string;
  orders: number;
  units: number;
  revenue: number;
  currency: string;
}

export async function salesSummary(params: {
  from: Date;
  to: Date;
  groupBy: SalesGroupBy;
  currency: string;
}): Promise<SalesSummaryRow[]> {
  // Inline the groupBy unit as raw SQL. Safe: `SalesGroupBy` is a string
  // union of three literals validated upstream by the report's zod enum,
  // so there's no user-controlled string reaching here. Bound parameters
  // for date_trunc's unit argument can cause Postgres to treat the two
  // occurrences (SELECT + GROUP BY) as distinct expressions.
  const bucket = sql<Date>`date_trunc(${sql.raw(`'${params.groupBy}'`)}, ${schema.orders.createdAt})`;
  const rows = await db
    .select({
      period: bucket,
      category: schema.products.category,
      orders: sql<number>`count(*)::int`,
      units: sql<number>`coalesce(sum(${schema.orders.quantity}),0)::int`,
      revenue: sql<number>`coalesce(sum(${schema.orders.quantity} * ${schema.products.priceCents}),0)::float / 100`,
    })
    .from(schema.orders)
    .innerJoin(schema.products, sql`${schema.products.id} = ${schema.orders.productId}`)
    .where(
      and(
        gte(schema.orders.createdAt, params.from),
        lt(schema.orders.createdAt, params.to),
        sql`${schema.products.currency} = ${params.currency}`,
      ),
    )
    .groupBy(bucket, schema.products.category)
    .orderBy(bucket, schema.products.category);

  return rows.map((r) => ({ ...r, currency: params.currency }));
}
