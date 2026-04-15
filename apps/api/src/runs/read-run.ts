import { and, desc, eq, sql } from "drizzle-orm";
import { db, schema } from "../db/client.js";

export async function getRun(id: string) {
  const rows = await db.select().from(schema.runs).where(eq(schema.runs.id, id)).limit(1);
  return rows[0];
}

export async function listRuns(filters: { reportId?: string; status?: string; limit?: number }) {
  const limit = Math.min(filters.limit ?? 50, 200);
  const conds = [];
  if (filters.reportId) conds.push(eq(schema.runs.reportId, filters.reportId));
  if (filters.status)   conds.push(sql`${schema.runs.status} = ${filters.status}`);
  return db
    .select()
    .from(schema.runs)
    .where(conds.length ? and(...conds) : undefined)
    .orderBy(desc(schema.runs.createdAt))
    .limit(limit);
}
