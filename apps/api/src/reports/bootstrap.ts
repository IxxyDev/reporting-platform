import { registry } from "./registry.js";
import salesSummary from "./definitions/sales-summary.report.js";
import fxRates from "./definitions/fx-rates.report.js";

let booted = false;
export function bootstrapReports(): void {
  if (booted) return;
  registry.register(salesSummary as never);
  registry.register(fxRates as never);
  booted = true;
}
