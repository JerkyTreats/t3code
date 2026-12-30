import { describe, expect, it } from "@effect/vitest";
import { CASES } from "./cases.ts";
import { compareWithBaseline, gradeCase } from "./run.ts";

describe("global-agent-instructions eval grader", () => {
  it("passes every baseline compilation, recursion-guard, and replay-strip case", () => {
    const rows = CASES.map(gradeCase);
    for (const row of rows) {
      expect(row.failures, row.id).toEqual([]);
      expect(row.pass, row.id).toBe(true);
    }
  });

  it("reports regressions and improvements cleanly against a baseline", () => {
    const baseline = [
      { id: "a", pass: true, failures: [], bundleDigest: "1", maxCodexEntryBytes: 100 },
      { id: "b", pass: false, failures: ["bad"], bundleDigest: "1", maxCodexEntryBytes: 100 },
    ];
    const current = [
      { id: "a", pass: false, failures: ["regressed"], bundleDigest: "2", maxCodexEntryBytes: 100 },
      { id: "b", pass: true, failures: [], bundleDigest: "2", maxCodexEntryBytes: 100 },
    ];
    expect(compareWithBaseline(current, baseline)).toEqual({
      regressions: ["a"],
      improvements: ["b"],
      missingInBaseline: [],
      missingInCurrent: [],
    });
  });
});
