/**
 * llmfix CLI — contract harness for recorded LLM interactions.
 * Style: fail-closed, offline-first, CI-grade exit codes (0/1/2).
 */
import { readFileSync } from "fs";
import type { LlmfixResult } from "../shared/llmfix/index";
import { PolicyError, LlmfixError, evaluate, loadPolicy, formatJsonReport, formatTap } from "../shared/llmfix/index";

const HELP = `Usage: llmfix --policy <file.json> [--cassette <file.jsonl>] [--report json|tap] [--record]

Contract-harness gate for recorded LLM interactions. Validates a JSONL
cassette against a fail-closed invariant policy. Zero network, zero deps.

Exit codes: 0 = PASS, 1 = FAIL (violations), 2 = invalid input/env

Options:
  --policy   <file>   invariant policy JSON (required)
  --cassette <file>   JSONL cassette (default: stdin)
  --report   <fmt>    json | tap (default: tap)
  --record           pass recorded-new entries through while still
                     validating all others (CI-safe: violations still fail)
  --help             show this help`;

function parseArgs(argv: string[]): {
  policyPath?: string;
  cassettePath?: string;
  report: "tap" | "json";
  reportRaw?: string;
  record: boolean;
  help: boolean;
} {
  let policyPath: string | undefined;
  let cassettePath: string | undefined;
  let report: "tap" | "json" = "tap";
  let reportRaw: string | undefined;
  let record = false;
  let help = false;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--policy") policyPath = argv[++i];
    else if (arg === "--cassette") cassettePath = argv[++i];
    else if (arg === "--report") {
      const next = argv[++i];
      reportRaw = next;
      if (next === "json" || next === "tap") report = next;
    } else if (arg === "--record") record = true;
    else if (arg === "--help") help = true;
  }
  return { policyPath, cassettePath, report, reportRaw, record, help };
}

async function readCassette(path?: string): Promise<string> {
  if (path) return readFileSync(path, "utf8");
  return await new Promise<string>((resolve, reject) => {
    let data = "";
    process.stdin.setEncoding("utf8");
    process.stdin.on("data", (chunk) => data += chunk);
    process.stdin.on("end", () => resolve(data));
    process.stdin.on("error", reject);
  });
}

export async function main(argv?: string[]): Promise<number> {
  const resolved = argv ?? process.argv.slice(2);
  const args = parseArgs(resolved);
  if (args.help) {
    console.log(HELP);
    return 0;
  }
  if (!args.policyPath) {
    console.error("error: --policy <file> is required");
    return 2;
  }
  if (args.reportRaw !== undefined && args.reportRaw !== "json" && args.reportRaw !== "tap") {
    console.error(`error: --report must be "json" or "tap" (got "${args.reportRaw}")`);
    return 2;
  }
  const reportFormat: "tap" | "json" = args.report as "tap" | "json";

  let policyText: string;
  try {
    policyText = readFileSync(args.policyPath, "utf8");
  } catch {
    console.error(`error: cannot read policy file "${args.policyPath}"`);
    return 2;
  }
  let policy;
  try {
    policy = loadPolicy(policyText);
  } catch (err) {
    console.error(`error: invalid policy: ${err instanceof Error ? err.message : String(err)}`);
    return 2;
  }

  let cassette;
  try {
    cassette = await readCassette(args.cassettePath);
  } catch (err) {
    console.error(`error: cannot read cassette: ${err instanceof Error ? err.message : String(err)}`);
    return 2;
  }

  if (args.record) {
    // Record mode: lines carrying "recorded_new": true stay in the cassette
    // and are still validated (CI-safe), but the flag itself is stripped so
    // it never leaks into policy checks. Stray marker-only lines are dropped.
    const kept: string[] = [];
    for (const raw of cassette.split(/\r?\n/)) {
      if (raw.trim() === "") continue;
      let parsed: unknown;
      try {
        parsed = JSON.parse(raw);
      } catch {
        kept.push(raw); // let the parser report it, fail-closed
        continue;
      }
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        const entry = parsed as Record<string, unknown>;
        if (entry.recorded_new === true) {
          const { recorded_new: _dropped, ...rest } = entry;
          if (Object.keys(rest).length === 0) continue; // stray marker
          kept.push(JSON.stringify(rest));
          continue;
        }
      }
      kept.push(raw);
    }
    cassette = kept.join("\n");
    if (cassette.trim() === "") {
      console.log(formatTap({
        ok: true,
        policyName: policy.name,
        interactions: 0,
        violations: 0,
        warnings: 0,
        infos: 0,
        findings: [],
        errors: [],
      }));
      return 0;
    }
  }

  let result: LlmfixResult;
  try {
    result = evaluate(policy, cassette);
  } catch (err) {
    if (err instanceof PolicyError || err instanceof LlmfixError) {
      console.error(`error: evaluation failed: ${err.message}`);
      return 2;
    }
    throw err;
  }

  console.log(reportFormat === "json" ? formatJsonReport(result) : formatTap(result));
  return result.ok ? 0 : 1;
}

const entry = process.argv[1] ?? "";
if (entry.endsWith("llmfix.ts") || entry.endsWith("llmfix.js")) {
  main().then((code) => process.exit(code));
}
