import { describe, it, expect } from "vitest";
import { join, dirname } from "path";
import { fileURLToPath } from "url";
import { scan } from "../../scanner/index.js";
import { LocalFileSource } from "../../scanner/local-source.js";
import { FlagLintConfigSchema } from "../../config.js";
import { buildAuditReport } from "../index.js";

const ENTERPRISE_SRC = join(
  dirname(fileURLToPath(import.meta.url)),
  "../../../examples/enterprise-checkout-service/src"
);

describe("buildAuditReport — enterprise-checkout-service", () => {
  it("summary.totalFlags > 0", async () => {
    const config = FlagLintConfigSchema.parse({});
    const scanResult = await scan(new LocalFileSource(ENTERPRISE_SRC), config);
    const report = buildAuditReport(scanResult, scanResult.migrationInventory ?? []);
    expect(report.summary.totalFlags).toBeGreaterThan(0);
  });

  it("summary.highRisk >= 0", async () => {
    const config = FlagLintConfigSchema.parse({});
    const scanResult = await scan(new LocalFileSource(ENTERPRISE_SRC), config);
    const report = buildAuditReport(scanResult, scanResult.migrationInventory ?? []);
    expect(report.summary.highRisk).toBeGreaterThanOrEqual(0);
  });

  it("flags are sorted HIGH → MEDIUM → LOW", async () => {
    const config = FlagLintConfigSchema.parse({});
    const scanResult = await scan(new LocalFileSource(ENTERPRISE_SRC), config);
    const report = buildAuditReport(scanResult, scanResult.migrationInventory ?? []);

    const riskOrder: Record<string, number> = { high: 0, medium: 1, low: 2 };
    for (let i = 1; i < report.flags.length; i++) {
      expect(riskOrder[report.flags[i]!.riskLevel]).toBeGreaterThanOrEqual(
        riskOrder[report.flags[i - 1]!.riskLevel]
      );
    }
  });

  it("every flag has a valid riskLevel", async () => {
    const config = FlagLintConfigSchema.parse({});
    const scanResult = await scan(new LocalFileSource(ENTERPRISE_SRC), config);
    const report = buildAuditReport(scanResult, scanResult.migrationInventory ?? []);

    for (const flag of report.flags) {
      expect(["high", "medium", "low"]).toContain(flag.riskLevel);
    }
  });

  it("summary counts match flag array counts", async () => {
    const config = FlagLintConfigSchema.parse({});
    const scanResult = await scan(new LocalFileSource(ENTERPRISE_SRC), config);
    const report = buildAuditReport(scanResult, scanResult.migrationInventory ?? []);

    const { flags, summary } = report;
    expect(flags.length).toBe(summary.totalFlags);
    expect(flags.filter((f) => f.riskLevel === "high").length).toBe(summary.highRisk);
    expect(flags.filter((f) => f.riskLevel === "medium").length).toBe(summary.mediumRisk);
    expect(flags.filter((f) => f.riskLevel === "low").length).toBe(summary.lowRisk);
    expect(summary.highRisk + summary.mediumRisk + summary.lowRisk).toBe(summary.totalFlags);
  });
});

describe("buildAuditReport — wrapper provenance", () => {
  it("does not label a direct dynamic variation call as wrapper usage", async () => {
    const config = FlagLintConfigSchema.parse({ include: ["ld-dynamic.ts"], exclude: [] });
    const fixtures = join(
      dirname(fileURLToPath(import.meta.url)),
      "../../scanner/tests/fixtures"
    );
    const scanResult = await scan(new LocalFileSource(fixtures), config);
    const report = buildAuditReport(scanResult, scanResult.migrationInventory ?? []);

    expect(report.summary.wrapperUsages).toBe(0);
    expect(report.flags.flatMap((flag) => flag.riskReasons)).not.toContain("wrapper usage");
  });

  it("counts configured wrappers without promoting static wrapper calls to high risk", async () => {
    const config = FlagLintConfigSchema.parse({
      include: ["ld-wrapper.ts"],
      exclude: [],
      wrappers: ["flagPredicate"],
    });
    const fixtures = join(
      dirname(fileURLToPath(import.meta.url)),
      "../../scanner/tests/fixtures"
    );
    const scanResult = await scan(new LocalFileSource(fixtures), config);
    const report = buildAuditReport(scanResult, scanResult.migrationInventory ?? []);

    expect(report.summary.wrapperUsages).toBe(scanResult.totalUsages);
    expect(report.summary.highRisk).toBe(1);
    expect(report.summary.mediumRisk).toBe(2);
    expect(report.flags.find((flag) => flag.flagKey === "show-banner")).toMatchObject({
      riskLevel: "medium",
      riskReasons: ["unknown fallback"],
    });
    expect(report.flags.find((flag) => flag.flagKey === "dynamic")).toMatchObject({
      riskLevel: "high",
      riskReasons: ["dynamic key", "wrapper usage"],
    });
    expect(report.readiness.score).toBe(0);
  });

  it("preserves direct, wrapper, mixed, duplicate-key, and dynamic risk semantics", async () => {
    const config = FlagLintConfigSchema.parse({
      include: ["ld-wrapper-risk-matrix.ts"],
      exclude: [],
      wrappers: ["flagPredicate"],
    });
    const fixtures = join(
      dirname(fileURLToPath(import.meta.url)),
      "../../scanner/tests/fixtures"
    );
    const scanResult = await scan(new LocalFileSource(fixtures), config);
    const report = buildAuditReport(scanResult, scanResult.migrationInventory ?? []);
    const byKey = new Map(report.flags.map((flag) => [flag.flagKey, flag]));

    expect(byKey.get("direct-static")).toMatchObject({
      riskLevel: "medium",
      riskReasons: ["safely automatable"],
    });
    expect(byKey.get("wrapper-static")).toMatchObject({
      riskLevel: "medium",
      riskReasons: ["unknown fallback"],
    });
    expect(byKey.get("mixed-key")).toMatchObject({
      riskLevel: "medium",
      usageCount: 2,
    });
    expect(byKey.get("mixed-key")?.riskReasons).not.toContain("wrapper usage");

    const dynamic = byKey.get("dynamic");
    expect(dynamic).toMatchObject({ riskLevel: "high", usageCount: 2 });
    expect(dynamic?.riskReasons).toEqual(["dynamic key", "wrapper usage"]);
    expect(report.summary).toMatchObject({ highRisk: 1, mediumRisk: 3, wrapperUsages: 3 });
    expect(report.readiness).toMatchObject({ totalCalls: 6, automatableCalls: 2 });
  });

  it("tracks aliased import-verified wrappers without changing their static risk tier", async () => {
    const config = FlagLintConfigSchema.parse({
      include: ["ld-wrapper-import-verified.ts"],
      exclude: [],
      wrappers: [
        { import: "@company/flags", function: "useFeatureFlag" },
        { import: "@company/experimentation", function: "evaluate", flagKeyArgument: 1 },
      ],
    });
    const fixtures = join(
      dirname(fileURLToPath(import.meta.url)),
      "../../scanner/tests/fixtures"
    );
    const scanResult = await scan(new LocalFileSource(fixtures), config);
    const report = buildAuditReport(scanResult, scanResult.migrationInventory ?? []);

    expect(scanResult.usages.find((usage) => usage.flagKey === "aliased-flag")?.isWrapper).toBe(true);
    expect(report.summary.wrapperUsages).toBe(4);
    expect(report.flags.every((flag) => flag.riskLevel === "medium")).toBe(true);
    expect(report.flags.flatMap((flag) => flag.riskReasons)).not.toContain("wrapper usage");
  });
});
