import { z } from "zod";
import { defineReport } from "../registry.js";
import { fetchRates } from "../../sources/frankfurter.js";

const Params = z.object({
  from:    z.string().date(),
  to:      z.string().date(),
  base:    z.enum(["USD", "EUR", "GBP", "CHF"]).default("USD"),
  symbols: z.array(z.enum(["USD", "EUR", "GBP", "CHF", "JPY", "CAD", "AUD"]))
             .min(1)
             .default(["EUR", "GBP", "JPY"]),
});

export default defineReport({
  id: "fx-rates",
  title: "FX Rates",
  description: "Daily exchange rates from a public API over a date range.",
  formats: ["xlsx"],
  paramsSchema: Params,
  async execute({ params, ctx }) {
    ctx.progress(10);
    const data = await fetchRates({
      from: params.from,
      to: params.to,
      base: params.base,
      symbols: params.symbols,
      signal: ctx.signal,
    });
    ctx.progress(70);

    const columns = [
      { key: "date", label: "Date", type: "date" as const },
      ...params.symbols.map((s) => ({ key: s, label: s, type: "number" as const })),
    ];

    const rows = Object.entries(data.rates)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([date, rates]) => {
        const row: Record<string, string | number | Date | null> = { date: new Date(date) };
        for (const s of params.symbols) row[s] = rates[s] ?? null;
        return row;
      });

    return {
      columns,
      rows,
      meta: { title: `FX Rates (base ${params.base})`, generatedAt: new Date(), filters: params },
    };
  },
});
