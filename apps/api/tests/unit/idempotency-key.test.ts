import { describe, it, expect } from "vitest";
import { idempotencyKey } from "../../src/runs/idempotency.js";

describe("idempotencyKey", () => {
  it("produces identical keys for same inputs regardless of param key order", () => {
    const a = idempotencyKey("r", "xlsx", { b: 1, a: 2 });
    const b = idempotencyKey("r", "xlsx", { a: 2, b: 1 });
    expect(a).toBe(b);
  });

  it("produces different keys for different reports or formats", () => {
    const base = { from: "2026-01-01", to: "2026-01-31" };
    const k1 = idempotencyKey("r1", "xlsx", base);
    const k2 = idempotencyKey("r2", "xlsx", base);
    const k3 = idempotencyKey("r1", "pdf",  base);
    expect(new Set([k1, k2, k3]).size).toBe(3);
  });

  it("produces different keys for different params", () => {
    const k1 = idempotencyKey("r", "xlsx", { from: "2026-01-01" });
    const k2 = idempotencyKey("r", "xlsx", { from: "2026-01-02" });
    expect(k1).not.toBe(k2);
  });

  it("handles nested objects and arrays deterministically", () => {
    const k1 = idempotencyKey("r", "xlsx", { s: ["b", "a"], n: { y: 1, x: 2 } });
    const k2 = idempotencyKey("r", "xlsx", { n: { x: 2, y: 1 }, s: ["b", "a"] });
    expect(k1).toBe(k2);
  });
});
