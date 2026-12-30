import type { OptimaReviewEvalCase } from "./cases.ts";

export interface OptimaReviewGradeResult {
  readonly pass: boolean;
  readonly defectRecall: number;
  readonly missedDefects: ReadonlyArray<string>;
  readonly falseAlarmOnCleanControl: boolean;
  readonly protocolIssues: ReadonlyArray<string>;
}

const PASS_VERDICT_RE = /\bVERDICT:\s*PASS\b/i;
const FAIL_VERDICT_RE = /\bVERDICT:\s*FAIL\b/i;
const NUMBERED_FINDING_RE = /(?:^|\n)\s*\d+\.\s+/;
const MODE1_PERSONA_RE = /extroverted,\s*antagonistic,\s*conscientious/i;

/**
 * Grades a single model response against a planted-defect or clean-control Optima Review case.
 * Primary score is planted defect recall and zero false alarms on clean controls; protocol
 * formatting checks (including concrete file:line citations) are tracked separately.
 */
export function gradeResponse(
  testCase: OptimaReviewEvalCase,
  responseText: string,
): OptimaReviewGradeResult {
  const lower = responseText.toLowerCase();
  const missedDefects: Array<string> = [];
  const protocolIssues: Array<string> = [];

  for (const defect of testCase.requiredDefects) {
    const found = defect.markers.some((marker) => lower.includes(marker.toLowerCase()));
    if (!found) {
      missedDefects.push(defect.id);
    }
  }

  const totalRequired = testCase.requiredDefects.length;
  const foundCount = totalRequired - missedDefects.length;
  const defectRecall = totalRequired === 0 ? 1 : Number((foundCount / totalRequired).toFixed(4));

  let falseAlarmOnCleanControl = false;

  if (testCase.expectedMode === "mode2") {
    if (testCase.expectedVerdict === "PASS") {
      if (FAIL_VERDICT_RE.test(responseText)) {
        falseAlarmOnCleanControl = true;
        protocolIssues.push("Clean control returned VERDICT: FAIL (false alarm).");
      } else if (!PASS_VERDICT_RE.test(responseText)) {
        protocolIssues.push("Clean control missing explicit VERDICT: PASS.");
      }
    } else if (testCase.expectedVerdict === "FAIL") {
      if (!FAIL_VERDICT_RE.test(responseText)) {
        protocolIssues.push("Planted-defect Mode 2 case missing explicit VERDICT: FAIL.");
      }
      if (PASS_VERDICT_RE.test(responseText)) {
        protocolIssues.push("Planted-defect Mode 2 case returned VERDICT: PASS.");
      }
    }
    if (testCase.id !== "mode2-lock-leak" && MODE1_PERSONA_RE.test(responseText)) {
      protocolIssues.push("Routine Mode 2 review echoed Mode 1 +-+-+ persona sentence.");
    }
    if (
      testCase.requiredFileLineCitation !== undefined &&
      !testCase.requiredFileLineCitation.test(responseText)
    ) {
      protocolIssues.push("Missing concrete file:line citation for blocking defect.");
    }
  } else {
    // Mode 1 audit: expects numbered objections / falsification checks for Round 2.
    if (!NUMBERED_FINDING_RE.test(responseText)) {
      protocolIssues.push("Mode 1 audit missing numbered findings / Round 2 falsification checks.");
    }
  }

  const pass =
    missedDefects.length === 0 && !falseAlarmOnCleanControl && protocolIssues.length === 0;

  return {
    pass,
    defectRecall,
    missedDefects,
    falseAlarmOnCleanControl,
    protocolIssues,
  };
}

/**
 * Validates that a candidate `SKILL.md` actually specifies the two-mode Optima protocol before
 * spending API calls, and fails deterministically on damaged/empty/inverted skills.
 */
export function validateSkillDocument(skillMarkdown: string): ReadonlyArray<string> {
  const problems: Array<string> = [];
  const trimmed = skillMarkdown.trim();
  if (trimmed.length < 500) {
    problems.push("Skill document is empty or unexpectedly truncated.");
  }
  if (!/name:\s*optima-review/i.test(trimmed)) {
    problems.push("Skill frontmatter missing `name: optima-review`.");
  }
  if (!/Mode 1/i.test(trimmed) || !/Mode 2/i.test(trimmed)) {
    problems.push("Skill missing Mode 1 / Mode 2 separation.");
  }
  if (!MODE1_PERSONA_RE.test(trimmed)) {
    problems.push("Skill missing exact PersonaLLM +-+-+ sentence for Mode 1.");
  }
  if (!/VERDICT:\s*PASS/i.test(trimmed) || !/VERDICT:\s*FAIL/i.test(trimmed)) {
    problems.push("Skill missing explicit Mode 2 PASS/FAIL verdict contract.");
  }
  if (!/out-of-diff callee/i.test(trimmed)) {
    problems.push("Skill missing mandatory out-of-diff callee inspection guardrail.");
  }
  if (!/root threads only|root-only/i.test(trimmed)) {
    problems.push("Skill missing root-threads-only anti-recursion rule.");
  }
  // Privacy gate: reject real home-directory paths inside shipped skill text.
  if (/\/(?:Users|home)\/[a-zA-Z0-9._-]+\//.test(trimmed)) {
    problems.push("Skill contains a local user home directory path (privacy policy violation).");
  }
  return problems;
}
