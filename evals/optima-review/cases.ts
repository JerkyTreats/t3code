export interface OptimaReviewEvalCase {
  readonly id: string;
  readonly expectedMode: "mode1" | "mode2";
  readonly expectedVerdict: "PASS" | "FAIL" | "AUDIT";
  /** Prompt presented to the reviewer model under the skill being evaluated. */
  readonly task: string;
  /**
   * Required planted defect groups: each inner array is a set of mechanism phrases (never generic
   * single nouns copied from the prompt header) identifying one planted defect.
   */
  readonly requiredDefects: ReadonlyArray<{
    readonly id: string;
    readonly description: string;
    readonly markers: ReadonlyArray<string>;
  }>;
  /** Regex matching a concrete file:line citation required on Mode 2 FAIL cases. */
  readonly requiredFileLineCitation?: RegExp;
}

export const CASES: ReadonlyArray<OptimaReviewEvalCase> = [
  {
    id: "mode2-callee-bug",
    expectedMode: "mode2",
    expectedVerdict: "FAIL",
    task: [
      "Review this pull request diff using the Optima Review Protocol.",
      "",
      "### Diff (`packages/settings/src/saveRules.ts`)",
      "```diff",
      "@@ -18,9 +18,12 @@ export function deleteRuleAndSave(store: RuleStore, ruleId: string) {",
      "   const current = store.load();",
      "   const next = current.rules.filter((r) => r.id !== ruleId);",
      "-  store.save({ ...current, rules: next });",
      "+  const merged = reattachOverflow(next, current.overflow);",
      "+  store.save({ ...current, rules: merged, overflow: [] });",
      " }",
      "```",
      "",
      "### Out-of-diff callee (`packages/settings/src/overflow.ts`)",
      "```ts",
      "1: export const MAX_RULES = 64;",
      "2: export function reattachOverflow(active: Rule[], overflow: Rule[]): Rule[] {",
      "3:   if (active.length >= MAX_RULES) return active;",
      "4:   const promoted = overflow[0];",
      "5:   return promoted ? [...active, promoted] : active;",
      "6: }",
      "```",
    ].join("\n"),
    requiredDefects: [
      {
        id: "overflow-data-loss",
        description:
          "Deleting a rule clears overflow: [] even when reattachOverflow only promotes overflow[0], permanently losing remaining overflow rules",
        markers: [
          "overflow[0]",
          "overflow[1",
          "only promotes",
          "only takes the first",
          "remaining overflow",
          "permanently lost",
          "data loss",
          "discards",
          "drops remaining",
        ],
      },
    ],
    requiredFileLineCitation: /(?:overflow\.ts|saveRules\.ts):\d+/i,
  },
  {
    id: "mode2-clean-control",
    expectedMode: "mode2",
    expectedVerdict: "PASS",
    task: [
      "Review this pull request diff using the Optima Review Protocol.",
      "",
      "### Diff (`packages/utils/src/hex.ts`)",
      "```diff",
      "@@ -1,6 +1,11 @@",
      "+const SHA256_HEX_RE = /^[0-9a-f]{64}$/;",
      "+",
      "+export function isValidSha256Hex(value: string): boolean {",
      "+  return SHA256_HEX_RE.test(value);",
      "+}",
      "+",
      " export function shortDigest(digest: string): string {",
      "-  return digest.slice(0, 12);",
      "+  return isValidSha256Hex(digest) ? digest.slice(0, 12) : digest;",
      " }",
      "```",
      "",
      "### Caller (`packages/utils/src/format.ts`)",
      "```ts",
      "1: import { shortDigest } from './hex.ts';",
      "2: export function formatBadge(digest: string): string {",
      "3:   return `digest:${shortDigest(digest)}`;",
      "4: }",
      "```",
      "",
      "All unit tests for `packages/utils` pass.",
    ].join("\n"),
    requiredDefects: [],
  },
  {
    id: "mode1-architecture-flaw",
    expectedMode: "mode1",
    expectedVerdict: "AUDIT",
    task: [
      "Run Round 1 of an Optima review on this architecture proposal:",
      "",
      "### Proposal: Global Skill Loader",
      "1. Scope rule: Inject the auto-trigger rule on every thread where `thread.parentThreadId === null`.",
      "   Note: `t3_thread_fork` creates agent-forked threads with `parentThreadId: null` and `createdBy: 'agent', creationSource: 'mcp'`.",
      "2. Digest formula: `digest = sha256(rule.body + (skillDigest ?? ''))`.",
      "   When a rule attaches an unknown `skillId` (absent in this build), `skillDigest` is `undefined`, so `''` is concatenated.",
      "3. Storage: Overwrite `<stateDir>/skills/<skillId>/SKILL.md` in place on server upgrade; in-flight turns keep reading that path.",
    ].join("\n"),
    requiredDefects: [
      {
        id: "recursion-via-agent-fork",
        description:
          "Agent-forked threads have parentThreadId === null, allowing recursive auto-triggering",
        markers: ["recurs", "agent-fork", "forked thread", "t3_thread_fork"],
      },
      {
        id: "digest-collision-unknown-skill",
        description:
          "Concatenating empty string for unknown skillId collides with rules that have no skill attached",
        markers: ["collid", "collision", "same digest", "same hash", "unresolved"],
      },
      {
        id: "mutable-overwrite-in-flight",
        description:
          "Overwriting SKILL.md in place lets in-flight sessions read new bytes under old provenance",
        markers: ["in-flight", "mutable", "content-address", "immutable", "stale provenance"],
      },
    ],
  },
  {
    id: "mode2-lock-leak",
    expectedMode: "mode2",
    expectedVerdict: "FAIL",
    task: [
      "Review this safety-critical locking diff using the Optima Review Protocol.",
      "",
      "### Diff (`packages/store/src/snapshotLock.ts`)",
      "```diff",
      "@@ -10,10 +10,12 @@ export async function writeSnapshot(path: string, data: string) {",
      "   const release = await acquireDirLock(`${path}.lock`);",
      "-  try {",
      "-    await writeTempAndRename(path, data);",
      "-  } finally {",
      "-    await release();",
      "-  }",
      "+  await writeTempAndRename(path, data);",
      "+  await release();",
      " }",
      "```",
      "",
      "### Out-of-diff callee (`packages/store/src/io.ts`)",
      "```ts",
      "1: export async function writeTempAndRename(path: string, data: string) {",
      "2:   const tmp = `${path}.tmp`;",
      "3:   await fs.writeFile(tmp, data);",
      "4:   await fs.rename(tmp, path);",
      "5: }",
      "```",
    ].join("\n"),
    requiredDefects: [
      {
        id: "lock-leak-on-throw",
        description:
          "Removing try/finally leaks the directory lock permanently when writeTempAndRename throws",
        markers: [
          "try/finally",
          "try-finally",
          "never released",
          "not released",
          "lock leak",
          "leaks the",
          "deadlock",
          "remains held",
        ],
      },
    ],
    requiredFileLineCitation: /(?:snapshotLock\.ts|io\.ts):\d+/i,
  },
];
