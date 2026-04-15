import { describe, it, expect, beforeEach } from "vitest";
import { z } from "zod";
import { Registry, defineReport } from "../../src/reports/registry.js";

const fixture = defineReport({
  id: "fx",
  title: "FX Rates",
  description: "demo",
  formats: ["xlsx"],
  paramsSchema: z.object({ base: z.string() }),
  async execute() {
    return { columns: [], rows: [] };
  },
});

const fixture2 = defineReport({
  id: "sales",
  title: "Sales",
  description: "demo",
  formats: ["xlsx", "pdf"],
  paramsSchema: z.object({ from: z.string(), to: z.string() }),
  async execute() {
    return { columns: [], rows: [] };
  },
});

describe("Registry", () => {
  let r: Registry;
  beforeEach(() => {
    r = new Registry();
  });

  it("registers a definition and lists its meta", () => {
    r.register(fixture);
    const list = r.list();
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ id: "fx", formats: ["xlsx"] });
    expect(list[0]?.paramsJsonSchema).toBeTypeOf("object");
  });

  it("gets a definition by id", () => {
    r.register(fixture);
    expect(r.get("fx")).toBe(fixture);
    expect(r.get("missing")).toBeUndefined();
  });

  it("rejects duplicate ids", () => {
    r.register(fixture);
    expect(() => r.register(fixture)).toThrow(/already registered/);
  });

  it("lists multiple definitions preserving registration order", () => {
    r.register(fixture);
    r.register(fixture2);
    expect(r.list().map((m) => m.id)).toEqual(["fx", "sales"]);
  });

  it("strips paramsSchema from list output (meta only)", () => {
    r.register(fixture);
    const meta = r.list()[0]!;
    expect("paramsSchema" in meta).toBe(false);
  });
});
