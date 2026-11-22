import { describe, it, expect, afterEach } from "vitest";
import { spawnSync } from "child_process";
import { chmodSync, mkdtempSync, writeFileSync, mkdirSync, rmSync, readFileSync } from "fs";
import { join, dirname } from "path";
import { tmpdir } from "os";
import { fileURLToPath } from "url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "../../..");
// Use the pre-built dist entry so that tsup defines (__PKG_VERSION__, __PKG_DESCRIPTION__) are resolved.
const ENTRY = join(ROOT, "dist/bin/flaglint.js");
const FIXTURES = join(ROOT, "src/scanner/tests/fixtures");

function cli(...args: string[]) {
  return spawnSync(process.execPath, [ENTRY, ...args], {
    cwd: ROOT,
    encoding: "utf8",
    timeout: 30000,
    maxBuffer: 1024 * 1024,
    // Suppress update notifier so tests don't depend on network or cache state
    env: { ...process.env, FLAGLINT_NO_UPDATE_CHECK: "1" },
  });
}

const tmpDirs: string[] = [];

afterEach(() => {
  for (const d of tmpDirs.splice(0)) {
    try { rmSync(d, { recursive: true, force: true }); } catch {}
  }
});

function makeTmpDir(files: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), "flaglint-cli-test-"));
  tmpDirs.push(dir);
  for (const [name, content] of Object.entries(files)) {
    writeFileSync(join(dir, name), content, "utf8");
  }
  return dir;
}

// ── exit codes ────────────────────────────────────────────────────────────────

describe("CLI — exit codes", () => {
  it("exits 2 on invalid --format before doing any I/O", () => {
    const r = cli("scan", "--format", "bogus", FIXTURES);
    expect(r.status).toBe(2);
  });

  const configFailures = [
    { name: "missing explicit config", file: null, stderr: "Configuration file not found" },
    { name: "malformed JSON", file: '{"include":[}', stderr: "Error reading" },
    { name: "schema-invalid config", file: '{"include":1}', stderr: "Error in" },
    { name: "unsupported provider", file: '{"provider":"unleash"}', stderr: "not supported" },
  ] as const;
  const configCommands = [
    { name: "scan", args: (dir: string) => ["scan", dir, "--format", "json"] },
    { name: "audit", args: (dir: string) => ["audit", dir, "--format", "json"] },
    { name: "validate", args: (dir: string) => ["validate", dir, "--format", "sarif"] },
    { name: "migrate", args: (dir: string) => ["migrate", dir, "--dry-run"] },
  ] as const;

  for (const failure of configFailures) {
    for (const command of configCommands) {
      it(`${command.name} exits 2 with empty stdout for ${failure.name}`, () => {
        const source = "export const value = true;";
        const dir = makeTmpDir({ "flag.ts": source });
        const configPath = join(dir, "explicit-config.json");
        if (failure.file !== null) writeFileSync(configPath, failure.file, "utf8");

        const r = cli(...command.args(dir), "--config", configPath);

        expect(r.status).toBe(2);
        expect(r.stdout).toBe("");
        expect(r.stderr).toContain(failure.stderr);
        expect(r.stderr).toContain("explicit-config.json");
        expect(readFileSync(join(dir, "flag.ts"), "utf8")).toBe(source);
      });
    }
  }

  for (const command of configCommands) {
    it(`${command.name} executes normally with a valid explicit config`, () => {
      const source = "export const value = true;";
      const dir = makeTmpDir({
        "flag.ts": source,
        "explicit-config.json": '{"include":["**/*.ts"]}',
      });
      const r = cli(
        ...command.args(dir),
        "--config",
        join(dir, "explicit-config.json")
      );
      expect(r.status).toBe(0);
      expect(r.stderr).not.toContain("Configuration file");
      expect(readFileSync(join(dir, "flag.ts"), "utf8")).toBe(source);
    });
  }

  it.runIf(process.platform !== "win32")(
    "exits 2 with an accurate diagnostic when an explicit config is unreadable",
    () => {
      const dir = makeTmpDir({
        "flag.ts": "export const value = true;",
        "unreadable.json": "{}",
      });
      const configPath = join(dir, "unreadable.json");
      chmodSync(configPath, 0o000);
      try {
        const r = cli("scan", dir, "--format", "json", "--config", configPath);
        expect(r.status).toBe(2);
        expect(r.stdout).toBe("");
        expect(r.stderr).toContain("Permission denied reading configuration file");
        expect(r.stderr).toContain("unreadable.json");
      } finally {
        chmodSync(configPath, 0o600);
      }
    }
  );

  it("exits 0 when stale flags are found (scan is inventory, not enforcement)", () => {
    // FIXTURES contains old-checkout and temp-debug-mode — both stale by keyword.
    // scan should always exit 0; enforcement exit codes belong only in `validate`.
    const r = cli("scan", FIXTURES);
    expect(r.status).toBe(0);
    expect(r.stderr).toContain("potentially stale");
  });

  it("exits 0 when no LaunchDarkly usage found", () => {
    const dir = makeTmpDir({ "plain.ts": "const x = 1 + 2;" });
    const r = cli("scan", dir);
    expect(r.status).toBe(0);
  });

  it("exits 0 when LD usage exists but no flags are stale", () => {
    // Hook-only usage produces flagKey="*" which is excluded from stale checks
    const dir = makeTmpDir({
      "hooks.tsx": `import { useLDClient } from 'launchdarkly-react-client-sdk'\nconst c = useLDClient()`,
    });
    const r = cli("scan", dir);
    expect(r.status).toBe(0);
  });

  it("exits 0 for a normal one-file LaunchDarkly flag with default config", () => {
    const dir = makeTmpDir({
      "flag.ts": [
        "import LaunchDarkly from 'launchdarkly-node-server-sdk';",
        "const ldClient = LaunchDarkly.init('sdk-key');",
        "export const enabled = ldClient.boolVariation('checkout-enabled', context, false);",
      ].join("\n"),
    });
    const r = cli("scan", dir);
    expect(r.status).toBe(0);
    expect(r.stderr).not.toContain("potentially stale");
  });

  it("exits 0 with minFileCount staleness signal (scan is inventory, not enforcement)", () => {
    const dir = makeTmpDir({
      "flaglint.config.json": JSON.stringify({ minFileCount: 1 }),
      "flag.ts": [
        "import LaunchDarkly from 'launchdarkly-node-server-sdk';",
        "const ldClient = LaunchDarkly.init('sdk-key');",
        "export const enabled = ldClient.boolVariation('checkout-enabled', context, false);",
      ].join("\n"),
    });
    const r = spawnSync(process.execPath, [ENTRY, "scan", dir], { cwd: dir, encoding: "utf8", timeout: 30000 });
    expect(r.status).toBe(0);
    expect(r.stderr).toContain("potentially stale");
  });

  it("exits 1 on directory not found", () => {
    const r = cli("scan", "/nonexistent-flaglint-test-dir-xyz");
    expect(r.status).toBe(1);
  });
});

// ── stdout / stderr routing ───────────────────────────────────────────────────

describe("CLI — stdout/stderr routing", () => {
  it("writes the report body to stdout, summary to stderr", () => {
    const r = cli("scan", "--format", "json", FIXTURES);
    // Report (JSON) goes to stdout
    expect(() => JSON.parse(r.stdout)).not.toThrow();
   // Summary goes to stderr, not stdout
      expect(r.stdout).not.toContain("Scan complete");
      expect(r.stderr).toContain("Scan complete");

// duration formatting should be present
      expect(r.stderr).toMatch(/\d+ms|\d+\.\d+s/);
  });

  it("stderr contains stale warning when stale flags exist", () => {
    const r = cli("scan", FIXTURES);
    expect(r.stderr).toContain("stale");
  });

  it("stderr contains the invalid-format error, not stdout", () => {
    const r = cli("scan", "--format", "bad");
    expect(r.stderr).toContain("Invalid format");
    expect(r.stdout).toBe("");
  });
});

// ── json output validity ──────────────────────────────────────────────────────

describe("CLI — json output", () => {
  it("produces valid parseable JSON with --format json", () => {
    const r = cli("scan", "--format", "json", FIXTURES);
    const parsed = JSON.parse(r.stdout) as Record<string, unknown>;
    expect(parsed).toHaveProperty("scannedAt");
    expect(parsed).toHaveProperty("scanRoot");
    expect(parsed).toHaveProperty("scannedFiles");
    expect(parsed).toHaveProperty("usages");
    expect(parsed).toHaveProperty("generatedAt");
  });
});

// ── sarif output validity ─────────────────────────────────────────────────────

describe("CLI — sarif output", () => {
  it("produces valid SARIF with --format sarif", () => {
    const r = cli("scan", "--format", "sarif", FIXTURES);
    const parsed = JSON.parse(r.stdout) as {
      version: string;
      runs: Array<{ tool: { driver: { name: string } }; results: unknown[] }>;
    };
    expect(parsed.version).toBe("2.1.0");
    expect(parsed.runs[0]?.tool.driver.name).toBe("FlagLint");
    expect(parsed.runs[0]?.results.length).toBeGreaterThan(0);
  });
});

// ── --output flag ─────────────────────────────────────────────────────────────

describe("CLI — --output flag", () => {
  it("writes report to file when --output is given", () => {
    const dir = makeTmpDir({});
    const outFile = join(dir, "report.json");
    const r = cli("scan", "--format", "json", "--output", outFile, FIXTURES);
    // stdout should be empty when writing to file
    expect(r.stdout.trim()).toBe("");
    // file should exist and be valid JSON
    const content = readFileSync(outFile, "utf8");
    expect(() => JSON.parse(content)).not.toThrow();
  });
});

// ── Update notifier ───────────────────────────────────────────────────────────

describe("Update notifier", () => {
  it("is suppressed when FLAGLINT_NO_UPDATE_CHECK=1", () => {
    const r = spawnSync(process.execPath, [ENTRY, "scan", FIXTURES], {
      cwd: ROOT,
      encoding: "utf8",
      env: { ...process.env, FLAGLINT_NO_UPDATE_CHECK: "1" },
    });
    expect(r.stderr).not.toMatch(/Update available/);
  });

  it("is suppressed in CI environments", () => {
    const r = spawnSync(process.execPath, [ENTRY, "scan", FIXTURES], {
      cwd: ROOT,
      encoding: "utf8",
      env: { ...process.env, CI: "1", FLAGLINT_NO_UPDATE_CHECK: undefined },
    });
    expect(r.stderr).not.toMatch(/Update available/);
  });

  it("shows notification when cache contains a newer version", () => {
    const configDir = mkdtempSync(join(tmpdir(), "flaglint-update-test-"));
    tmpDirs.push(configDir);
    const cacheDir = join(configDir, "flaglint");
    mkdirSync(cacheDir, { recursive: true });
    writeFileSync(
      join(cacheDir, "update-check.json"),
      JSON.stringify({ latestVersion: "99.99.99", checkedAt: Date.now() })
    );
    const r = spawnSync(process.execPath, [ENTRY, "scan", FIXTURES], {
      cwd: ROOT,
      encoding: "utf8",
      env: {
        ...process.env,
        XDG_CONFIG_HOME: configDir,
        CI: undefined,
        GITHUB_ACTIONS: undefined,
        FLAGLINT_NO_UPDATE_CHECK: undefined,
      },
    });
    expect(r.stderr).toMatch(/Update available/);
    expect(r.stderr).toMatch(/99\.99\.99/);
    expect(r.stderr).toMatch(/npm install -g flaglint/);
    expect(r.stderr).toMatch(/brew upgrade flaglint/);
  });
});

// ── --no-color flag ───────────────────────────────────────────────────────────

describe("CLI — --no-color flag", () => {
  it("disables ANSI color output when --no-color is used", () => {
    // Forcing color so chalk doesn't auto-disable in non-TTY environments
    const r = spawnSync(process.execPath, [ENTRY, "scan", FIXTURES, "--no-color"], {
      cwd: ROOT,
      encoding: "utf8",
      env: { ...process.env, FORCE_COLOR: "1" },
    });
    expect(r.stderr).not.toMatch(/\x1B\[[0-9;]*m/g);
  });

  it("disables ANSI color output when NO_COLOR=1 is set", () => {
    const r = spawnSync(process.execPath, [ENTRY, "scan", FIXTURES], {
      cwd: ROOT,
      encoding: "utf8",
      env: { ...process.env, FORCE_COLOR: "1", NO_COLOR: "1" },
    });
    expect(r.stderr).not.toMatch(/\x1B\[[0-9;]*m/g);
  });

  it("disables ANSI color output for audit command when NO_COLOR=1 is set", () => {
    const r = spawnSync(process.execPath, [ENTRY, "audit", FIXTURES], {
      cwd: ROOT,
      encoding: "utf8",
      env: { ...process.env, FORCE_COLOR: "1", NO_COLOR: "1" },
    });
    expect(r.stderr).not.toMatch(/\x1B\[[0-9;]*m/g);
    expect(r.stdout).not.toMatch(/\x1B\[[0-9;]*m/g);
  });

});
