import { describe, it, expect } from "vitest";
import { parseConfig } from "../../src/config.js";

describe("parseConfig", () => {
  const base = {
    NODE_ENV: "test",
    PORT: "4000",
    LOG_LEVEL: "info",
    DATABASE_URL: "postgres://u:p@h:5432/d",
    REDIS_URL: "redis://h:6379",
    S3_ENDPOINT: "http://h:9000",
    S3_REGION: "us-east-1",
    S3_BUCKET: "reports",
    S3_ACCESS_KEY: "k",
    S3_SECRET_KEY: "s",
    S3_FORCE_PATH_STYLE: "true",
    FRANKFURTER_URL: "https://api.frankfurter.app",
  };

  it("parses valid env", () => {
    const c = parseConfig(base);
    expect(c.port).toBe(4000);
    expect(c.s3.forcePathStyle).toBe(true);
  });

  it("rejects missing required vars", () => {
    expect(() => parseConfig({ ...base, DATABASE_URL: "" })).toThrow();
  });

  it("coerces numeric PORT", () => {
    const c = parseConfig({ ...base, PORT: "5000" });
    expect(c.port).toBe(5000);
  });
});
