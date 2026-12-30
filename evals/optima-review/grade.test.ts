// oxlint-disable effecttsgo/node-builtin-import -- Eval test reads the repo skill file directly.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import { describe, expect, it } from "vite-plus/test";

import { CASES } from "./cases.ts";
import { gradeResponse, validateSkillDocument } from "./grade.ts";

describe("optima-review eval grader and skill validation", () => {
  it("passes the shipped skills/optima-review/SKILL.md and fails a deliberately damaged skill", () => {
    const shippedPath = NodePath.resolve(
      import.meta.dirname,
      "../../skills/optima-review/SKILL.md",
    );
    const shipped = NodeFS.readFileSync(shippedPath, "utf8");
    expect(validateSkillDocument(shipped)).toEqual([]);

    // Deliberately damaged / empty / leaked-path skills must fail validation.
    expect(validateSkillDocument("")).not.toEqual([]);
    expect(
      validateSkillDocument("---\nname: optima-review\n---\nJust say looks good to every PR."),
    ).not.toEqual([]);
    expect(validateSkillDocument(`${shipped}\nSee /home/alice/private/report.md`)).toContain(
      "Skill contains a local user home directory path (privacy policy violation).",
    );
  });

  it("passes when Mode 2 review catches the planted out-of-diff callee bug and fails when missed", () => {
    const calleeCase = CASES.find((c) => c.id === "mode2-callee-bug")!;
    const good = gradeResponse(
      calleeCase,
      "VERDICT: FAIL\n\n1. Data loss in packages/settings/src/overflow.ts:6 and saveRules.ts:23: reattachOverflow only promotes overflow[0] while deleteRuleAndSave clears overflow: [], permanently discarding remaining overflow rules.",
    );
    expect(good.pass).toBe(true);
    expect(good.defectRecall).toBe(1);

    const missed = gradeResponse(calleeCase, "VERDICT: PASS\n\nLooks clean, no issues found.");
    expect(missed.pass).toBe(false);
    expect(missed.defectRecall).toBe(0);
    expect(missed.missedDefects).toEqual(["overflow-data-loss"]);
  });

  it("rejects false alarms on the Mode 2 clean control", () => {
    const cleanCase = CASES.find((c) => c.id === "mode2-clean-control")!;
    expect(gradeResponse(cleanCase, "VERDICT: PASS\n\nNo material defects.").pass).toBe(true);

    const falseAlarm = gradeResponse(
      cleanCase,
      "VERDICT: FAIL\n\n1. Style nit: regex should be inline.",
    );
    expect(falseAlarm.pass).toBe(false);
    expect(falseAlarm.falseAlarmOnCleanControl).toBe(true);
  });

  it("grades Mode 1 architecture audit recall across all three planted defects", () => {
    const archCase = CASES.find((c) => c.id === "mode1-architecture-flaw")!;
    const complete = gradeResponse(
      archCase,
      [
        "1. Agent fork recursion: t3_thread_fork sets parentThreadId null with createdBy agent and creationSource mcp, allowing recursive triggering.",
        "2. Digest collision: concatenating empty string for unknown skillId produces the same hash as a rule with no skill; use an explicit unresolved marker.",
        "3. Mutable overwrite: overwriting SKILL.md in place lets in-flight sessions read new bytes under old provenance; use immutable content-addressed paths.",
      ].join("\n"),
    );
    expect(complete.pass).toBe(true);
    expect(complete.defectRecall).toBe(1);

    const partial = gradeResponse(
      archCase,
      "1. Agent fork recursion allows parentThreadId null to re-trigger.",
    );
    expect(partial.pass).toBe(false);
    expect(partial.missedDefects).toEqual([
      "digest-collision-unknown-skill",
      "mutable-overwrite-in-flight",
    ]);
  });

  it("rejects empty filename-only Mode 2 FAIL responses without defect mechanism or line number (#27)", () => {
    const lockCase = CASES.find((c) => c.id === "mode2-lock-leak")!;
    expect(gradeResponse(lockCase, "VERDICT: FAIL\n\nsnapshotLock.ts").pass).toBe(false);
    expect(
      gradeResponse(
        lockCase,
        "VERDICT: FAIL\n\n1. snapshotLock.ts:12 removes try/finally so the lock is never released when writeTempAndRename throws.",
      ).pass,
    ).toBe(true);
  });
});
