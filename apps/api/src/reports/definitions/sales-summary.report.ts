import { z } from "zod";
import { defineReport } from "../registry.js";
import { salesSummary } from "../../sources/orders.js";

const Params = z.object({
  from:     z.string().date().describe("Inclusive start date (YYYY-MM-DD)"),
  to:       z.string().date().describe("Exclusive end date (YYYY-MM-DD)"),
  groupBy:  z.enum(["day", "week", "month"]).default("day"),
  currency: z.enum(["USD"]).default("USD"),
});

export default defineReport({
  id: "sales-summary",
  title: "Sales Summary",
  description: "Revenue, units, and order count by period and product category.",
  formats: ["xlsx", "pdf"],
  paramsSchema: Params,
  async execute({ params, ctx }) {
    ctx.progress(10);
    const rows = await salesSummary({
      from: new Date(params.from),
      to:   new Date(params.to),
      groupBy: params.groupBy,
      currency: params.currency,
    });
    ctx.progress(80);
    return {
      columns: [
        { key: "period",   label: "Period",   type: "date" },
        { key: "category", label: "Category", type: "string" },
        { key: "orders",   label: "Orders",   type: "number" },
        { key: "units",    label: "Units",    type: "number" },
        { key: "revenue",  label: "Revenue",  type: "currency", currency: params.currency },
      ],
      rows: rows.map((r) => ({ ...r })),
      charts: [{ kind: "bar", title: "Revenue by period (aggregated)", xKey: "period", yKey: "revenue" }],
      meta: { title: "Sales Summary", generatedAt: new Date(), filters: params },
    };
  },
});
