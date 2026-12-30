#!/usr/bin/env node
import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { utf8ByteLength } from "@t3tools/contracts/globalAgentInstructions";
import { compileGlobalAgentInstructions } from "@t3tools/provider-core/server/globalAgentInstructions";
import {
  stripT3PromptInstructions,
  t3AcpPromptWithInstructions,
} from "@t3tools/provider-core/server/orchestrationInstructions";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Command from "effect/cli/Command";
import * as Flag from "effect/cli/Flag";

import { CASES, type GlobalAgentInstructionEvalCase } from "./cases.ts";

export interface GlobalAgentInstructionEvalRow {
  readonly id: string;
  readonly pass: boolean;
  readonly failures: ReadonlyArray<string>;
  readonly bundleDigest: string;
  readonly maxCodexEntryBytes: number;
}

const Results = Schema.fromJsonString(
  Schema.Array(
    Schema.Struct({
      id: Schema.String,
      pass: Schema.Boolean,
      failures: Schema.Array(Schema.String),
      bundleDigest: Schema.String,
      maxCodexEntryBytes: Schema.Number,
    }),
  ),
);
const decodeResults = Schema.decodeEffect(Results);
const encodeResults = Schema.encodeEffect(Results);

class CasesFailed extends Schema.TaggedError<CasesFailed>()("CasesFailed", {
  ids: Schema.Array(Schema.String),
}) {
  override get message(): string {
    return `Failed: ${this.ids.join(", ")}`;
  }
}

export function gradeCase(testCase: GlobalAgentInstructionEvalCase): GlobalAgentInstructionEvalRow {
  const failures: Array<string> = [];
  const compiled = compileGlobalAgentInstructions({ rules: testCase.rules }, testCase.thread);
  if (compiled.rootEligible !== testCase.expectRootEligible) {
    failures.push(
      `rootEligible=${String(compiled.rootEligible)} expected ${String(testCase.expectRootEligible)}`,
    );
  }
  const actualActive = compiled.activeRules.map((rule) => rule.id);
  if (JSON.stringify(actualActive) !== JSON.stringify(testCase.expectActiveRuleIds)) {
    failures.push(
      `activeRules=${JSON.stringify(actualActive)} expected ${JSON.stringify(testCase.expectActiveRuleIds)}`,
    );
  }
  const actualAll = compiled.allScopeRules.map((rule) => rule.id);
  if (JSON.stringify(actualAll) !== JSON.stringify(testCase.expectAllScopeRuleIds)) {
    failures.push(
      `allScopeRules=${JSON.stringify(actualAll)} expected ${JSON.stringify(testCase.expectAllScopeRuleIds)}`,
    );
  }
  const maxCodexEntryBytes = compiled.codexEntries.reduce(
    (max, [, value]) => Math.max(max, utf8ByteLength(value)),
    0,
  );
  if (compiled.codexEntries.length !== testCase.expectActiveRuleIds.length) {
    failures.push(
      `codexEntries.length=${compiled.codexEntries.length} expected ${testCase.expectActiveRuleIds.length}`,
    );
  }
  for (const expectedId of testCase.expectActiveRuleIds) {
    const rule = testCase.rules.find((entry) => entry.id === expectedId);
    const codexEntry = compiled.codexEntries.find(
      ([key]) => key === `t3_code_global_rule_${expectedId}`,
    );
    if (codexEntry === undefined || (rule !== undefined && !codexEntry[1].includes(rule.body))) {
      failures.push(`codexEntry missing rendered body for active rule '${expectedId}'`);
    }
  }
  if (maxCodexEntryBytes > testCase.expectCodexMaxBytes) {
    failures.push(
      `maxCodexEntryBytes=${maxCodexEntryBytes} exceeds ${testCase.expectCodexMaxBytes}`,
    );
  }
  const wrapped = t3AcpPromptWithInstructions({
    prompt: "hello",
    state: {
      interactionMode: "default",
      hasT3Mcp: false,
      hasDeviceTools: false,
      hasBrowserTools: false,
      ...(compiled.rendered.length > 0 ? { globalRules: compiled.rendered } : {}),
    },
  });
  if (testCase.expectActiveRuleIds.length > 0) {
    for (const expectedId of testCase.expectActiveRuleIds) {
      const rule = testCase.rules.find((entry) => entry.id === expectedId);
      if (rule !== undefined && !wrapped.includes(rule.body)) {
        failures.push(`ACP prompt missing rendered body for active rule '${expectedId}'`);
      }
    }
    if (!wrapped.includes("<t3_global_rule")) {
      failures.push("ACP prompt missing <t3_global_rule> envelope for active rules");
    }
  } else if (wrapped.includes("<t3_global_rule")) {
    failures.push("ACP prompt unexpectedly included <t3_global_rule> when zero rules apply");
  }
  const expectedActiveSet = new Set(testCase.expectActiveRuleIds);
  for (const excludedRule of testCase.rules) {
    if (expectedActiveSet.has(excludedRule.id)) continue;
    if (wrapped.includes(excludedRule.body)) {
      failures.push(`ACP prompt leaked excluded rule '${excludedRule.id}'`);
    }
    if (compiled.codexEntries.some(([, value]) => value.includes(excludedRule.body))) {
      failures.push(`Codex entries leaked excluded rule '${excludedRule.id}'`);
    }
  }
  if (stripT3PromptInstructions(wrapped) !== "hello") {
    failures.push("ACP replay stripping did not recover exact user prompt");
  }
  return {
    id: testCase.id,
    pass: failures.length === 0,
    failures,
    bundleDigest: compiled.bundleDigest,
    maxCodexEntryBytes,
  };
}

export function compareWithBaseline(
  current: ReadonlyArray<GlobalAgentInstructionEvalRow>,
  baseline: ReadonlyArray<GlobalAgentInstructionEvalRow>,
): {
  readonly regressions: ReadonlyArray<string>;
  readonly improvements: ReadonlyArray<string>;
  readonly missingInBaseline: ReadonlyArray<string>;
  readonly missingInCurrent: ReadonlyArray<string>;
} {
  const byId = new Map(baseline.map((row) => [row.id, row]));
  const currentIds = new Set(current.map((row) => row.id));
  const regressions: Array<string> = [];
  const improvements: Array<string> = [];
  const missingInBaseline: Array<string> = [];
  const missingInCurrent: Array<string> = [];
  for (const row of current) {
    const prev = byId.get(row.id);
    if (prev === undefined) {
      missingInBaseline.push(row.id);
      continue;
    }
    if (prev.pass && !row.pass) regressions.push(row.id);
    if (!prev.pass && row.pass) improvements.push(row.id);
  }
  for (const row of baseline) {
    if (!currentIds.has(row.id)) missingInCurrent.push(row.id);
  }
  return { regressions, improvements, missingInBaseline, missingInCurrent };
}

const command = Command.make(
  "global-agent-instructions",
  {
    out: Flag.String("out"),
    baseline: Flag.String("baseline").pipe(Flag.withDefault("")),
    fixture: Flag.String("case").pipe(Flag.withDefault("all")),
  },
  Effect.fn("globalAgentInstructionsEval.run")(function* ({ out, baseline, fixture }) {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const caseFilter =
      fixture === "all"
        ? undefined
        : new Set(
            fixture
              .split(",")
              .map((s) => s.trim())
              .filter(Boolean),
          );
    const selected = CASES.filter((c) => caseFilter === undefined || caseFilter.has(c.id));
    if (selected.length === 0) {
      return yield* new CasesFailed({
        ids: [`no-matching-cases:${fixture}`],
      });
    }
    const rows = selected.map(gradeCase);
    const passed = rows.filter((row) => row.pass).length;
    const summaryLines = [
      `# global-agent-instructions eval`,
      `Passed: ${passed}/${rows.length}`,
      ...rows.map(
        (row) =>
          `- ${row.pass ? "PASS" : "FAIL"} ${row.id} (maxCodexBytes=${row.maxCodexEntryBytes})${row.failures.length > 0 ? `: ${row.failures.join("; ")}` : ""}`,
      ),
    ];
    let baselineDrift = false;
    if (baseline) {
      const prior = yield* fs.readFileString(baseline).pipe(Effect.flatMap(decodeResults));
      const diff = compareWithBaseline(rows, prior);
      baselineDrift =
        diff.regressions.length > 0 ||
        diff.missingInBaseline.length > 0 ||
        diff.missingInCurrent.length > 0;
      summaryLines.push(
        `Baseline diff: ${diff.improvements.length} improved, ${diff.regressions.length} regressed, ${diff.missingInBaseline.length} new, ${diff.missingInCurrent.length} missing`,
      );
    }
    const summary = `${summaryLines.join("\n")}\n`;
    yield* fs.makeDirectory(out, { recursive: true });
    yield* fs.writeFileString(path.join(out, "results.json"), yield* encodeResults(rows));
    yield* fs.writeFileString(path.join(out, "summary.md"), summary);
    yield* Console.log(summary);
    const failed = rows.filter((row) => !row.pass).map((row) => row.id);
    if (failed.length > 0 || baselineDrift) {
      return yield* new CasesFailed({
        ids: failed.length > 0 ? failed : ["baseline-drift"],
      });
    }
  }),
);

if (import.meta.main) {
  Command.run(command, { version: "1" }).pipe(
    Effect.provide(NodeServices.layer),
    NodeRuntime.runMain,
  );
}
