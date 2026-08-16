// tools/llmfix.ts
import { readFileSync } from "fs";

// shared/llmfix/index.ts
var LLMFIX_SCHEMA_VERSION = "llmfix/v1";
var PolicyError = class extends Error {
  constructor(message) {
    super(message);
    this.name = "PolicyError";
  }
};
var LlmfixError = class extends Error {
  constructor(message) {
    super(message);
    this.name = "LlmfixError";
  }
};
var MAX_LINE_BYTES = 64 * 1024;
var VALID_RULE_TYPES = [
  "argSchema",
  "requiredParams",
  "forbiddenParams",
  "modelVocabulary",
  "maxTokens",
  "streamChunks"
];
function loadPolicy(text) {
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    throw new PolicyError(`Policy is not valid JSON: ${message}`);
  }
  if (!parsed || typeof parsed !== "object") {
    throw new PolicyError("Policy must be a JSON object");
  }
  const obj = parsed;
  const known = /* @__PURE__ */ new Set(["schemaVersion", "name", "rules"]);
  for (const key of Object.keys(obj)) {
    if (!known.has(key)) {
      throw new PolicyError(`Unknown policy field: "${key}"`);
    }
  }
  if (obj.schemaVersion !== LLMFIX_SCHEMA_VERSION) {
    throw new PolicyError(
      `Unsupported policy schemaVersion "${String(obj.schemaVersion)}" (expected ${LLMFIX_SCHEMA_VERSION})`
    );
  }
  if (typeof obj.name !== "string" || obj.name.length === 0) {
    throw new PolicyError('Policy "name" must be a non-empty string');
  }
  if (!Array.isArray(obj.rules)) {
    throw new PolicyError('Policy "rules" must be an array');
  }
  const rules = [];
  for (const raw of obj.rules) {
    if (!raw || typeof raw !== "object") {
      throw new PolicyError("Every rule must be an object");
    }
    const r = raw;
    const ruleKnown = /* @__PURE__ */ new Set(["id", "type", "params", "severity"]);
    for (const key of Object.keys(r)) {
      if (!ruleKnown.has(key)) {
        throw new PolicyError(`Unknown rule field: "${key}" (rule "${String(r.id)}")`);
      }
    }
    if (typeof r.id !== "string" || r.id.length === 0) {
      throw new PolicyError("Every rule needs a string id");
    }
    if (typeof r.type !== "string" || r.type.length === 0) {
      throw new PolicyError(`Rule "${r.id}" needs a string type`);
    }
    if (!VALID_RULE_TYPES.includes(r.type)) {
      throw new PolicyError(`Rule "${r.id}" has unknown type "${r.type}"`);
    }
    if (typeof r.params !== "object" || r.params === null) {
      throw new PolicyError(`Rule "${r.id}" needs a params object`);
    }
    const severity = r.severity === "warning" ? "warning" : r.severity === "info" ? "info" : "violation";
    rules.push({ id: r.id, type: r.type, params: r.params, severity });
  }
  return { schemaVersion: LLMFIX_SCHEMA_VERSION, name: obj.name, rules };
}
function parseCassette(text) {
  const interactions = [];
  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i];
    if (raw === void 0 || raw.trim() === "") continue;
    if (Buffer.byteLength(raw, "utf8") > MAX_LINE_BYTES) {
      throw new LlmfixError(`Line ${i + 1} exceeds the ${MAX_LINE_BYTES} byte cap`);
    }
    let entry2;
    try {
      entry2 = JSON.parse(raw);
    } catch {
      throw new LlmfixError(`Line ${i + 1} is not valid JSON`);
    }
    if (!entry2 || typeof entry2 !== "object" || Array.isArray(entry2)) {
      throw new LlmfixError(`Line ${i + 1} is not a JSON object`);
    }
    const e = entry2;
    if (!e.request || typeof e.request !== "object" || Array.isArray(e.request)) {
      throw new LlmfixError(`Line ${i + 1} is missing a request object`);
    }
    interactions.push({
      request: e.request,
      response: e.response,
      recorded_at: typeof e.recorded_at === "number" ? e.recorded_at : void 0
    });
  }
  return interactions;
}
function asJsonValue(value) {
  return value;
}
function validateSchema(value, schema) {
  if (!schema || typeof schema !== "object" || Array.isArray(schema)) {
    return null;
  }
  const s = schema;
  if (s.type) {
    const ok = s.type === "string" ? typeof value === "string" : s.type === "number" ? typeof value === "number" : s.type === "integer" ? typeof value === "number" && Number.isInteger(value) : s.type === "boolean" ? typeof value === "boolean" : s.type === "null" ? value === null : s.type === "array" ? Array.isArray(value) : s.type === "object" ? value !== null && typeof value === "object" && !Array.isArray(value) : false;
    if (!ok) return `expected type "${s.type}"`;
  }
  if (s.type === "array" && Array.isArray(value) && s.items) {
    for (let i = 0; i < value.length; i++) {
      const inner = validateSchema(value[i], s.items);
      if (inner) return `item ${i}: ${inner}`;
    }
  }
  if ((s.type === "object" || !s.type) && value !== null && typeof value === "object" && !Array.isArray(value) && s.properties) {
    const obj = value;
    for (const [prop, sub] of Object.entries(s.properties)) {
      if (prop in obj) {
        const inner = validateSchema(obj[prop], sub);
        if (inner) return `property "${prop}": ${inner}`;
      }
    }
  }
  if (s.type === "object" && value !== null && typeof value === "object" && !Array.isArray(value) && s.required) {
    const obj = value;
    for (const req of s.required) {
      if (!(req in obj)) return `missing required property "${req}"`;
    }
  }
  return null;
}
function evaluate(policy, text) {
  const result = {
    ok: true,
    policyName: policy.name,
    interactions: 0,
    violations: 0,
    warnings: 0,
    infos: 0,
    findings: [],
    errors: []
  };
  let interactions;
  try {
    interactions = parseCassette(text);
  } catch (err) {
    result.errors.push(err instanceof Error ? err.message : String(err));
    result.ok = false;
    return result;
  }
  result.interactions = interactions.length;
  if (interactions.length === 0) {
    result.findings.push({
      index: 0,
      ruleId: "-",
      severity: "warning",
      message: "Cassette is empty: no interactions to validate (no data means no proof)"
    });
    result.warnings += 1;
    result.ok = false;
    return result;
  }
  for (let i = 0; i < interactions.length; i++) {
    const it = interactions[i];
    const args = it.request.args ?? void 0;
    const argsJson = asJsonValue(args ?? null);
    for (const rule of policy.rules) {
      let finding = null;
      switch (rule.type) {
        case "argSchema": {
          const schema = asJsonValue(rule.params.schema ?? null);
          const path = rule.params.path ?? "args";
          let target = asJsonValue(it.request ?? {});
          for (const part of path.split(".")) {
            if (part === "args" || !(target !== null && typeof target === "object")) {
              target = argsJson;
            } else if (target !== null && typeof target === "object" && !Array.isArray(target)) {
              target = target[part] ?? null;
            } else {
              target = null;
            }
          }
          const problem = validateSchema(target, schema);
          if (problem) {
            finding = { index: i + 1, ruleId: rule.id, severity: rule.severity, message: `Argument validation at "${path}" failed: ${problem}` };
          }
          break;
        }
        case "requiredParams": {
          const need = rule.params.params;
          if (Array.isArray(need)) {
            for (const p of need) {
              if (!args || !(p in args)) {
                finding = { index: i + 1, ruleId: rule.id, severity: rule.severity, message: `Required argument "${p}" is missing` };
                break;
              }
            }
          }
          break;
        }
        case "forbiddenParams": {
          const ban = rule.params.params;
          if (Array.isArray(ban)) {
            for (const p of ban) {
              if (args && p in args) {
                finding = { index: i + 1, ruleId: rule.id, severity: rule.severity, message: `Forbidden argument "${p}" is present` };
                break;
              }
            }
          }
          break;
        }
        case "modelVocabulary": {
          const allowed = rule.params.models;
          const model = typeof (it.request.model ?? void 0) === "string" ? String(it.request.model) : void 0;
          if (Array.isArray(allowed) && model && !allowed.includes(model)) {
            finding = { index: i + 1, ruleId: rule.id, severity: rule.severity, message: `Model "${model}" is not in the allowed vocabulary` };
          }
          break;
        }
        case "maxTokens": {
          const max = rule.params.max;
          const tokens = typeof (it.request.max_tokens ?? void 0) === "number" ? Number(it.request.max_tokens) : void 0;
          if (typeof max === "number" && typeof tokens === "number" && tokens > max) {
            finding = { index: i + 1, ruleId: rule.id, severity: rule.severity, message: `max_tokens ${tokens} exceeds cap ${max}` };
          }
          break;
        }
        case "streamChunks": {
          const expected = rule.params.count;
          const resp = it.response ?? void 0;
          if (typeof expected === "number" && Number.isInteger(expected) && resp && Array.isArray(resp.chunks)) {
            if (resp.chunks.length !== expected) {
              finding = { index: i + 1, ruleId: rule.id, severity: rule.severity, message: `Stream emitted ${resp.chunks.length} chunks, expected ${expected}` };
            }
          }
          break;
        }
      }
      if (finding) {
        result.findings.push(finding);
        if (finding.severity === "violation") result.violations += 1;
        else if (finding.severity === "warning") result.warnings += 1;
        else result.infos += 1;
        if (finding.severity === "violation") result.ok = false;
      }
    }
  }
  return result;
}
function formatTap(result) {
  const lines = [];
  lines.push("TAP version 14");
  lines.push(`1..${Math.max(result.interactions, 1)}`);
  lines.push(`# policy: ${result.policyName}`);
  lines.push(`# interactions evaluated: ${result.interactions}`);
  if (result.errors.length > 0) {
    for (const err of result.errors) {
      lines.push(`not ok 1 - [error] cassette: ${err}`);
    }
  } else if (result.interactions === 0) {
    lines.push(`not ok 1 - [warning] -: ${result.findings[0]?.message ?? "empty cassette"}`);
  } else if (result.violations === 0 && result.warnings === 0 && result.infos === 0) {
    lines.push(`ok 1 - all interactions conform to policy`);
  } else {
    for (const f of result.findings) {
      lines.push(`not ok ${f.index} - [${f.severity}] ${f.ruleId}: ${f.message}`);
    }
  }
  lines.push(`# violations: ${result.violations} | warnings: ${result.warnings} | infos: ${result.infos}`);
  lines.push(`# result: ${result.ok ? "PASS" : "FAIL"}`);
  return lines.join("\n") + "\n";
}
function formatJsonReport(result) {
  const report = {
    schemaVersion: LLMFIX_SCHEMA_VERSION,
    result: result.ok ? "PASS" : "FAIL",
    policy: result.policyName,
    interactions: result.interactions,
    violations: result.violations,
    warnings: result.warnings,
    infos: result.infos,
    findings: result.findings,
    errors: result.errors
  };
  return JSON.stringify(report, null, 2) + "\n";
}

// tools/llmfix.ts
var HELP = `Usage: llmfix --policy <file.json> [--cassette <file.jsonl>] [--report json|tap] [--record]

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
function parseArgs(argv) {
  let policyPath;
  let cassettePath;
  let report = "tap";
  let reportRaw;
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
async function readCassette(path) {
  if (path) return readFileSync(path, "utf8");
  return await new Promise((resolve, reject) => {
    let data = "";
    process.stdin.setEncoding("utf8");
    process.stdin.on("data", (chunk) => data += chunk);
    process.stdin.on("end", () => resolve(data));
    process.stdin.on("error", reject);
  });
}
async function main(argv) {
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
  if (args.reportRaw !== void 0 && args.reportRaw !== "json" && args.reportRaw !== "tap") {
    console.error(`error: --report must be "json" or "tap" (got "${args.reportRaw}")`);
    return 2;
  }
  const reportFormat = args.report;
  let policyText;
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
    const kept = [];
    for (const raw of cassette.split(/\r?\n/)) {
      if (raw.trim() === "") continue;
      let parsed;
      try {
        parsed = JSON.parse(raw);
      } catch {
        kept.push(raw);
        continue;
      }
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        const entry2 = parsed;
        if (entry2.recorded_new === true) {
          const { recorded_new: _dropped, ...rest } = entry2;
          if (Object.keys(rest).length === 0) continue;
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
        errors: []
      }));
      return 0;
    }
  }
  let result;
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
var entry = process.argv[1] ?? "";
if (entry.endsWith("llmfix.ts") || entry.endsWith("llmfix.js")) {
  main().then((code) => process.exit(code));
}
export {
  main
};
