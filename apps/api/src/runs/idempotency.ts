import { createHash } from "node:crypto";

function canonical(value: unknown): unknown {
  if (value === null || typeof value !== "object") return value;
  if (Array.isArray(value)) return value.map(canonical);
  const keys = Object.keys(value as Record<string, unknown>).sort();
  const out: Record<string, unknown> = {};
  for (const k of keys) out[k] = canonical((value as Record<string, unknown>)[k]);
  return out;
}

export function idempotencyKey(reportId: string, format: string, params: unknown): string {
  const payload = JSON.stringify({ reportId, format, params: canonical(params) });
  return createHash("sha256").update(payload).digest("hex");
}
