#!/usr/bin/env node
// An eval script, not server code: it reads and writes files directly.
// oxlint-disable effecttsgo/node-builtin-import
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeUtil from "node:util";
import * as Effect from "effect/Effect";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";

import { proxyConfig } from "../shared/proxy.ts";
import { CASES, type OptimaReviewEvalCase } from "./cases.ts";
import { gradeResponse, validateSkillDocument } from "./grade.ts";

const { values } = NodeUtil.parseArgs({
  options: {
    out: { type: "string" },
    model: { type: "string", multiple: true },
    skill: { type: "string" },
    case: { type: "string", multiple: true },
    samples: { type: "string", default: "3" },
    reasoning: { type: "string", default: "medium" },
    baseline: { type: "string" },
    allowDamagedSkill: { type: "boolean", default: false },
  },
});
if (!values.out) {
  throw new Error(
    "Use --out <directory> [--model <id>] [--skill <file>] [--samples <n>] [--baseline <dir>].",
  );
}
const outDirectory = NodePath.resolve(values.out);
const models = values.model ?? ["gpt-6.1-terra"];
const samplesPerCase = Number(values.samples);
if (!Number.isInteger(samplesPerCase) || samplesPerCase < 1) {
  throw new Error(`--samples must be a positive integer; got '${values.samples}'.`);
}
const repoRoot = NodePath.resolve(import.meta.dirname, "../..");
const skillFile =
  values.skill ?? NodePath.resolve(import.meta.dirname, "../../skills/optima-review/SKILL.md");
const rawSkill = NodeFS.readFileSync(skillFile, "utf8");
const skillDigest = NodeCrypto.createHash("sha256").update(rawSkill, "utf8").digest("hex");
// Never write raw absolute local paths into reports or stdout (#30).
const skillLabel = (() => {
  const rel = NodePath.relative(repoRoot, NodePath.resolve(skillFile));
  return !rel.startsWith("..") && !NodePath.isAbsolute(rel) ? rel : NodePath.basename(skillFile);
})();

const skillValidationErrors = validateSkillDocument(rawSkill);
if (skillValidationErrors.length > 0 && !values.allowDamagedSkill) {
  process.stderr.write(`Skill document validation failed for ${skillLabel}:\n`);
  for (const err of skillValidationErrors) {
    process.stderr.write(`  - ${err}\n`);
  }
  process.exit(1);
}
const skillBody = rawSkill.replace(/^---\n[\s\S]*?\n---\n/, "").trim();
const selected = values.case ? CASES.filter((entry) => values.case!.includes(entry.id)) : CASES;
if (selected.length === 0) {
  throw new Error(`No eval cases matched --case filter: ${(values.case ?? []).join(", ")}`);
}
const proxy = proxyConfig();

const Row = Schema.Struct({
  model: Schema.String,
  case: Schema.String,
  sample: Schema.Number,
  pass: Schema.Boolean,
  defectRecall: Schema.Number,
  missedDefects: Schema.Array(Schema.String),
  falseAlarmOnCleanControl: Schema.Boolean,
  protocolIssues: Schema.Array(Schema.String),
  tokens: Schema.Number,
});
type RowType = typeof Row.Type;
const encodeRow = Schema.encodeSync(Schema.fromJsonString(Row));
const decodeRow = Schema.decodeUnknownSync(Schema.fromJsonString(Row));
const decodeResponse = Schema.decodeUnknownSync(
  Schema.fromJsonString(
    Schema.Struct({
      output: Schema.Array(Schema.Record(Schema.String, Schema.Unknown)),
      usage: Schema.optional(Schema.Struct({ total_tokens: Schema.optional(Schema.Number) })),
    }),
  ),
);

function safeOutputFile(baseDir: string, rawKey: string, suffix: string): string {
  const sanitized = rawKey.replaceAll(/[^a-zA-Z0-9._-]/g, "_");
  const hash = NodeCrypto.createHash("sha256").update(rawKey, "utf8").digest("hex").slice(0, 8);
  const fileName = `${sanitized}-${hash}-${suffix.replaceAll(/[^a-zA-Z0-9._-]/g, "_")}`;
  const resolved = NodePath.resolve(baseDir, fileName);
  const rootWithSep = baseDir.endsWith(NodePath.sep) ? baseDir : `${baseDir}${NodePath.sep}`;
  if (!resolved.startsWith(rootWithSep)) {
    throw new Error(`Refusing to write outside output directory: ${fileName}`);
  }
  return resolved;
}

/** Majority-of-samples per (model, case) pass table for paired baseline comparison (#28). */
function majorityByModelCase(rows: ReadonlyArray<RowType>): Map<string, boolean> {
  const grouped = new Map<string, { pass: number; total: number }>();
  for (const row of rows) {
    const key = `${row.model}::${row.case}`;
    const entry = grouped.get(key) ?? { pass: 0, total: 0 };
    entry.total += 1;
    if (row.pass) entry.pass += 1;
    grouped.set(key, entry);
  }
  const result = new Map<string, boolean>();
  for (const [key, entry] of grouped) {
    result.set(key, entry.pass * 2 > entry.total);
  }
  return result;
}

const instructions = [
  "You are a cross-provider reviewer following the Optima Review Protocol below. Apply the appropriate mode directly to the user's artifact:",
  "",
  "<skill>",
  skillBody,
  "</skill>",
].join("\n");

const sample = Effect.fn("evaluateOptimaReview.sample")(function* (
  entry: OptimaReviewEvalCase,
  model: string,
  index: number,
) {
  const client = (yield* HttpClient.HttpClient).pipe(
    HttpClient.retryTransient({
      retryOn: "errors-and-responses",
      schedule: Schedule.exponential("2 seconds"),
      times: 4,
    }),
  );
  const response = yield* HttpClientRequest.post(`${proxy.url}/responses`).pipe(
    HttpClientRequest.setHeaders(proxy.headers),
    HttpClientRequest.bodyJson({
      model,
      instructions,
      input: [{ role: "user", content: entry.task }],
      reasoning: { effort: values.reasoning },
      store: false,
    }),
    Effect.flatMap(client.execute),
  );
  const body = yield* response.text;
  if (response.status !== 200) {
    return yield* Effect.die(new Error(`Model API ${response.status}: ${body}`));
  }
  const decoded = decodeResponse(body);
  const reply = decoded.output
    .filter((item) => item.type === "message")
    .flatMap((item) => (item.content as Array<{ text?: string }>).map((part) => part.text ?? ""))
    .join("");
  const graded = gradeResponse(entry, reply);
  return {
    model,
    case: entry.id,
    sample: index,
    pass: graded.pass,
    defectRecall: graded.defectRecall,
    missedDefects: [...graded.missedDefects],
    falseAlarmOnCleanControl: graded.falseAlarmOnCleanControl,
    protocolIssues: [...graded.protocolIssues],
    tokens: decoded.usage?.total_tokens ?? 0,
    reply,
  };
});

const jobs = models.flatMap((model) =>
  selected.flatMap((entry) =>
    Array.from({ length: samplesPerCase }, (_, index) => ({ entry, model, index })),
  ),
);

NodeFS.mkdirSync(outDirectory, { recursive: true });
const results = await Effect.runPromise(
  Effect.forEach(jobs, ({ entry, model, index }) => sample(entry, model, index), {
    concurrency: 4,
  }).pipe(Effect.provide(FetchHttpClient.layer)),
);

NodeFS.writeFileSync(
  NodePath.join(outDirectory, "results.jsonl"),
  `${results.map(({ reply: _reply, ...row }) => encodeRow(row)).join("\n")}\n`,
);
for (const result of results) {
  NodeFS.writeFileSync(
    safeOutputFile(outDirectory, result.model, `${result.case}-${result.sample}.md`),
    result.reply,
  );
}

const currentMajority = majorityByModelCase(results);
const majorityPassed = [...currentMajority.values()].filter(Boolean).length;
const meanRecall =
  results.reduce((sum, row) => sum + row.defectRecall, 0) / Math.max(1, results.length);
const falseAlarms = results.filter((row) => row.falseAlarmOnCleanControl).length;
const summaryLines = [
  `# optima-review eval`,
  `Skill: ${skillLabel} (sha256=${skillDigest.slice(0, 12)})`,
  `Majority passed: ${majorityPassed}/${currentMajority.size} model-case pairs (samples=${samplesPerCase}, mean defect recall=${(meanRecall * 100).toFixed(1)}%, clean-control false alarms=${falseAlarms})`,
  ...results.map(
    (row) =>
      `- ${row.pass ? "PASS" : "FAIL"} [${row.model}] ${row.case}#${row.sample} (recall=${(row.defectRecall * 100).toFixed(0)}%, tokens=${row.tokens})${
        row.missedDefects.length > 0 ? ` missed=[${row.missedDefects.join(",")}]` : ""
      }${row.protocolIssues.length > 0 ? ` issues=[${row.protocolIssues.join("; ")}]` : ""}`,
  ),
];

let baselineFailed = false;
if (values.baseline) {
  const baselineRows = NodeFS.readFileSync(NodePath.join(values.baseline, "results.jsonl"), "utf8")
    .split("\n")
    .filter(Boolean)
    .map((line) => decodeRow(line));
  const baselineMajority = majorityByModelCase(baselineRows);
  const regressions: Array<string> = [];
  const improvements: Array<string> = [];
  const unmatchedFailures: Array<string> = [];
  let comparedCount = 0;
  for (const [key, passedNow] of currentMajority) {
    const passedBefore = baselineMajority.get(key);
    if (passedBefore === undefined) {
      if (!passedNow) unmatchedFailures.push(key);
      continue;
    }
    comparedCount += 1;
    if (passedBefore && !passedNow) regressions.push(key);
    if (!passedBefore && passedNow) improvements.push(key);
  }
  baselineFailed = comparedCount === 0 || regressions.length > 0 || unmatchedFailures.length > 0;
  summaryLines.push(
    `Paired baseline diff (same model+case majority, compared=${comparedCount}): ${improvements.length} improved, ${regressions.length} regressed${
      regressions.length > 0 ? ` [${regressions.join(", ")}]` : ""
    }${unmatchedFailures.length > 0 ? `, unmatched failures [${unmatchedFailures.join(", ")}]` : ""}${
      comparedCount === 0 ? " (ERROR: disjoint baseline — 0 matching model+case pairs)" : ""
    }`,
  );
}

const summary = `${summaryLines.join("\n")}\n`;
NodeFS.writeFileSync(NodePath.join(outDirectory, "summary.md"), summary);
process.stdout.write(summary);
if (values.baseline ? baselineFailed : majorityPassed < currentMajority.size) {
  process.exit(1);
}
