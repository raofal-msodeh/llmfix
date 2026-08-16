import { execSync } from "child_process";
import { describe, it, expect, beforeAll } from "vitest";
import {
  CONFORMING_CASSETTE,
  BAD_MODEL_CASSETTE,
  MISSING_REQUEST_CASSETTE,
  INVALID_JSON_CASSETTE,
  RECORD_NOISE_CASSETTE,
  POLICY,
  INVALID_POLICY_JSON,
  UNKNOWN_RULE_POLICY,
} from "./fixtures/cassettes";
import { mkdirSync, writeFileSync, existsSync } from "fs";
import { join } from "path";

const DIST = join(import.meta.dirname ?? __dirname, "..", "dist", "tools", "llmfix.js");
const FIX = join(import.meta.dirname ?? __dirname, "..", "tests", "fixtures", "_cli");

function run(args: string, input: string): { out: string; err: string; code: number | null } {
  try {
    const out = execSync(`node ${DIST} ${args}`, {
      input,
      encoding: "utf8",
      env: { ...process.env },
      timeout: 15000,
    });
    return { out, err: "", code: 0 };
  } catch (err) {
    const e = err as { stdout?: string; stderr?: string; status?: number | null };
    return { out: e.stdout ?? "", err: e.stderr ?? "", code: e.status ?? null };
  }
}

beforeAll(() => {
  expect(existsSync(DIST), "dist/tools/llmfix.js must exist (pnpm build)").toBe(true);
  mkdirSync(FIX, { recursive: true });
  writeFileSync(join(FIX, "policy.json"), POLICY);
  writeFileSync(join(FIX, "policy.broken.json"), INVALID_POLICY_JSON);
  writeFileSync(join(FIX, "policy.unknown.json"), UNKNOWN_RULE_POLICY);
  writeFileSync(join(FIX, "cassette.ok.jsonl"), CONFORMING_CASSETTE);
  writeFileSync(join(FIX, "cassette.bad.jsonl"), BAD_MODEL_CASSETTE);
  writeFileSync(join(FIX, "cassette.invalid.jsonl"), INVALID_JSON_CASSETTE);
  writeFileSync(join(FIX, "cassette.noise.jsonl"), RECORD_NOISE_CASSETTE);
});

describe("CLI — black-box exit codes", () => {
  it("exits 0 on a conforming cassette", () => {
    const r = run(`--policy ${join(FIX, "policy.json")} --cassette ${join(FIX, "cassette.ok.jsonl")}`, "");
    expect(r.code).toBe(0);
    expect(r.out).toContain("all interactions conform");
  });

  it("exits 1 on a cassette with violations", () => {
    const r = run(`--policy ${join(FIX, "policy.json")} --cassette ${join(FIX, "cassette.bad.jsonl")}`, "");
    expect(r.code).toBe(1);
    expect(r.out).toContain("not ok");
  });

  it("exits 2 without --policy", () => {
    const r = run("", CONFORMING_CASSETTE);
    expect(r.code).toBe(2);
    expect(r.err).toContain("--policy");
  });

  it("exits 2 on a malformed policy", () => {
    const r = run(`--policy ${join(FIX, "policy.broken.json")} --cassette ${join(FIX, "cassette.ok.jsonl")}`, "");
    expect(r.code).toBe(2);
    expect(r.err).toContain("invalid policy");
  });

  it("exits 2 on a policy with an unknown rule type", () => {
    const r = run(`--policy ${join(FIX, "policy.unknown.json")} --cassette ${join(FIX, "cassette.ok.jsonl")}`, "");
    expect(r.code).toBe(2);
  });

  it("exits 2 on an unreadable policy path", () => {
    const r = run("--policy /no/such/file.json", "");
    expect(r.code).toBe(2);
  });

  it("exits 2 on an unreadable cassette path", () => {
    const r = run(`--policy ${join(FIX, "policy.json")} --cassette /no/such/file.jsonl`, "");
    expect(r.code).toBe(2);
  });

  it("exits 2 on an unsupported --report format", () => {
    const r = run(`--policy ${join(FIX, "policy.json")} --report xml --cassette ${join(FIX, "cassette.ok.jsonl")}`, "");
    expect(r.code).toBe(2);
    expect(r.err).toContain("xml");
  });

  it("exits 1 with a TAP header listing violation counts", () => {
    const r = run(`--policy ${join(FIX, "policy.json")} --cassette ${join(FIX, "cassette.bad.jsonl")}`, "");
    expect(r.code).toBe(1);
    expect(r.out).toContain("TAP version 14");
    expect(r.out).toMatch(/# violations: \d+/);
    expect(r.out).toContain("# result: FAIL");
  });

  it("emits JSON reports with --report json", () => {
    const r = run(`--policy ${join(FIX, "policy.json")} --report json --cassette ${join(FIX, "cassette.bad.jsonl")}`, "");
    expect(r.code).toBe(1);
    const report = JSON.parse(r.out);
    expect(report.schemaVersion).toBe("llmfix/v1");
    expect(report.result).toBe("FAIL");
    expect(report.violations).toBeGreaterThan(0);
  });

  it("reads the cassette from stdin when no --cassette is given", () => {
    const r = run(`--policy ${join(FIX, "policy.json")}`, CONFORMING_CASSETTE);
    expect(r.code).toBe(0);
    expect(r.out).toContain("all interactions conform");
  });

  it("--record strips the recorded_new flag but still validates that line and the rest", () => {
    const r = run(`--policy ${join(FIX, "policy.json")} --record --cassette ${join(FIX, "cassette.noise.jsonl")}`, "");
    expect(r.code).toBe(1);
    expect(r.out).toContain("Model \"gpt-99\" is not in the allowed vocabulary");
  });

  it("--record with a fully-recorded cassette exits 0 (nothing left to validate)", () => {
    // A stray marker-only line carries no request; dropping it leaves an
    // empty cassette, and --record reports an all-conform pass (exit 0).
    const recordedOnly = JSON.stringify({ recorded_new: true });
    writeFileSync(join(FIX, "cassette.marker-only.jsonl"), recordedOnly);
    const r = run(`--policy ${join(FIX, "policy.json")} --record --cassette ${join(FIX, "cassette.marker-only.jsonl")}`, "");
    expect(r.code).toBe(0);
    expect(r.out).toContain("# result: PASS");
  });

  it("--record keeps recorded-new interactions in the validation path", () => {
    const recordedBad = JSON.stringify({
      request: { model: "x", messages: [], args: {} },
      recorded_new: true,
    });
    writeFileSync(join(FIX, "cassette.recorded-bad.jsonl"), recordedBad);
    const r = run(`--policy ${join(FIX, "policy.json")} --record --cassette ${join(FIX, "cassette.recorded-bad.jsonl")}`, "");
    expect(r.code).toBe(1);
    expect(r.out).toContain("Model \"x\" is not in the allowed vocabulary");
  });

  it("fails closed when the cassette itself is malformed JSON", () => {
    const r = run(`--policy ${join(FIX, "policy.json")} --cassette ${join(FIX, "cassette.invalid.jsonl")}`, "");
    expect(r.code).toBe(1);
    expect(r.out).toContain("[error]");
  });

  it("--help prints usage and exits 0", () => {
    const r = run("--help", "");
    expect(r.code).toBe(0);
    expect(r.out).toContain("--policy");
    expect(r.out).toContain("--record");
  });
});
