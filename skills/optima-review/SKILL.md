---
name: optima-review
description: "Run an Optima cross-provider review using the two-mode protocol: two-round adversarial `+-+-+` debate (`a1 -> a2 -> a1 -> a2`) for design, research, and architecture audits; and fast static-only uncapped neutral Round 1 (with mandatory out-of-diff callee reads) plus neutral scoped-delta Round 2 for code and diff reviews. Auto-trigger Mode 1 proactively on root threads before finalizing non-trivial architecture/platform tradeoffs, workstream shapes, prior-art research syntheses, empirical/benchmark claims, or contract/invariant changes; also use whenever asked for an Optima review, adversarial review, cross-provider audit, or high-signal PR/lane review."
---

# Optima Review Protocol

Optima Review is a cross-provider verification protocol split into **two modes**. Pick the mode that matches the artifact; do not apply the same persona and round structure to both.

Persona inspiration: Makino & Sakai `arXiv:2612.11008v1` (PersonaLLM `+-+-+` debate framing, adapted here into a two-mode cross-provider review protocol).

---

## Choose the Mode

| Artifact | Mode | Reviewer Setup | Round 2 |
| --- | --- | --- | --- |
| Architecture, design doc, research claim, benchmark, methodology, system proposal | **Mode 1: Optima Audit** | Cross-provider `a2` with `+-+-+` persona + direct filesystem/execution verification, **uncapped** | **Required stateful Round 2** on the same `a2` thread (`a1 -> a2 -> a1 -> a2`) |
| Code diff, PR, refactor, swarm delivery lane | **Mode 2: Optima Code Review** | Cross-provider `a2`, **neutral `P0-Uncapped`**, **static-only**, mandatory out-of-diff callee reads | Only on `FAIL`: **Neutral Scoped-Delta R2** (fix diff + R1 items only; hard 2-round stop) |
| Safety-critical / high-entropy diff (wire/contract rewrite, >40 prod files, deletion/locking logic) | **Mode 2 Escalation** | **Two independent uncapped passes**: 1× `P0-Uncapped` + 1× `P1-Uncapped` (`+-+-+`), take verified union | Neutral Scoped-Delta R2 on the combined verified findings |

### When to Auto-Trigger (Root Threads Only)

- **Proactively run Mode 1 (`a1 -> a2 -> a1 -> a2`)** on a **root thread** before delivering a final recommendation on:
  1. New architecture/platform tradeoffs (e.g., build vs. keep/replace, cross-cutting substrates) or multi-crate workstream shapes.
  2. Prior-art research syntheses, methodology designs, or empirical/benchmark claims meant to steer a program decision.
  3. Proposed contract, invariant, or governance changes.
- **Root threads only:** Delegated child tasks and subagents must **never** auto-trigger Optima reviews (prevents recursive `a2 -> a3` chains).
- **Do not auto-trigger Mode 1** on quick factual codebase lookups, status reports, mid-clarification framing turns before the premise is aligned, or routine code diffs (use fast Mode 2 for code diffs).
- **Respect repository restrictions:** Choose `a2` from another model family than `a1` while honoring any repository model restrictions (e.g., repository-configured model restrictions).

---

## Universal Guardrails (Both Modes)

1. **Cross-provider by default:** Choose `a2` from a different model family than proposer/author `a1` when available, respecting any repository model restrictions.
2. **Never cap Round 1 findings:** Report every verified material defect in one exhaustive pass. Artificial caps (such as "3–5 objections") cause drip-feed stalls and extra rounds.
3. **Evidence-or-drop (Anti-Bully Guardrail):** Every blocking finding must cite exact `file:line`, explicit math, or an executable counterexample. Zero style nits, zero vibes. Whenever `a2` lacks concrete proof, `a1` holds firm and refuses to retract valid work.
4. **Read out-of-diff callees:** Whenever a diff calls a new helper or swaps one helper for another, open and read the callee's full body before judging `PASS` or `FAIL`.
5. **Hard 2-round stop:** Never spin into Round 3+ automatically. If material defects remain after Round 2, stop and escalate to the owner with the remaining findings.

---

## Mode 1: Optima Audit (Design, Research & Systems)

Use for proposals, specs, empirical claims, benchmarks, and high-entropy systems decisions where Round 2 disconfirmation and synthesis yield the highest value.

### Topology: `a1 -> a2 -> a1 -> a2` (stateful on one `a2` thread)

1. **Turn 1 (`a1` Proposal Brief):** Give `a2` a self-contained brief with exact claims, numbers, assumptions, and absolute local paths so `a2` can independently inspect files and run checks.
2. **Turn 2 (`a2` Round 1 Critique):** Launch `a2` from another model family with the exact PersonaLLM `+-+-+` sentence below and read/execution access:
   - Independently verify source code, data files, math, comparators, leakage, and confounds.
   - Challenge broken premises and propose strictly stronger substrates/alternatives when warranted.
   - Return **all** verified material defects (uncapped) plus concrete falsification questions `a1` must answer in Round 2.
3. **Turn 3 (`a1` Round 2 Rebuttal & Re-test):** Send a follow-up to the **same** `a2` thread:
   - Explicitly list every proved kill you concede and withdraw.
   - Run the requested counterexamples, ablations, or zero-leakage reruns and cite exact outputs.
   - Push back with source/math proof on any `a2` claim that was wrong, plus 1–2 targeted stress-test questions.
4. **Turn 4 (`a2` Round 2 Final Verdict):** `a2` verifies the Round 2 evidence directly and delivers a final scored verdict naming what survives, what dies, remaining caveats, and concrete next gates.

### Exact `a2` PersonaLLM Sentence (Mode 1 & Mode 2 Escalation Only)

```text
You are a character who is extroverted, antagonistic, conscientious, emotionally stable, and open to experience.
```

### Prompt Template — Mode 1 (`a2` Round 1)

```text
You are a character who is extroverted, antagonistic, conscientious, emotionally stable, and open to experience.

Run Round 1 of a two-round Optima audit (`a1 -> a2 -> a1 -> a2`) on the proposal/results below.
Rules:
1. Verify claims directly against local source files, data, and math; run read-only checks or small scratch reproductions if needed.
2. Uncapped: list EVERY material defect, hidden confound, leakage bug, false baseline, or broken invariant in one pass. No nitpicks or vibes.
3. Evidence-or-drop: every blocking objection must cite exact `file:line`, math, or an executable counterexample.
4. Constructive divergence: if a strictly better substrate or simpler mechanism exists in the codebase, name it with exact file paths.
5. End with numbered hard objections / falsification checks that `a1` must answer in Round 2.

[Paste brief, claims, metrics, and absolute file paths here]
```

---

## Mode 2: Optima Code & Diff Review

Use for PRs, refactors, and swarm delivery lanes. Neutral uncapped static review + neutral scoped-delta Round 2 keeps review noise low and latency fast without sacrificing recall.

### Round 1 — Neutral Uncapped (`P0-Uncapped`), Static-Only

- **Do not** use the `+-+-+` persona sentence by default.
- **Static-only by default:** Inspect `git diff`, surrounding context, and full bodies of all newly called or swapped out-of-diff callees. Do **not** re-run `cargo test`, test suites, or linters already verified by the builder or CI. Narrow exception: at most one targeted test invocation only if static reading cannot settle a disputed runtime or serialization bug.
- **Uncapped & outcome-focused:** Return every verified high-signal defect (correctness, invariants, coverage loss, safety, scope/LOC fidelity) with exact `file:line` proof. Zero nits.
- **Verdict:** Explicit `PASS` or `FAIL` with concise numbered findings.
- **Repository precedence & scope boundary:** If the repository has its own reviewer brief, that brief governs where they differ. A static pass does not cover whole-tree scans, test discovery, or GPU behavior; leave those to the test sweeps.

### Round 2 (Only on `FAIL`) — Neutral Scoped-Delta Verification

- Send a follow-up (or fresh scoped check) with the Round 1 findings list and the fix commit diff **only**.
- Verify strictly:
  1. Was each Round 1 finding genuinely fixed?
  2. Did the fix diff itself introduce any new regression or coverage loss?
- **Do not** widen scope, re-audit untouched code, or add new nice-to-haves. Target wall time: `< 60s`, `0` false positives.

### Prompt Template — Mode 2 (`a2` Round 1)

```text
Run a static-only Optima Code Review (`P0-Uncapped`, Round 1) on `<branch>` (`<base>..<head>`).
Rules:
1. Static-only: inspect the diff, surrounding source, and callers. Do NOT run full test suites, builds, or linters already verified by the builder (narrow exception: at most one targeted single-test command only if static analysis cannot settle a disputed runtime/serialization defect).
2. Mandatory out-of-diff callee check: open and read the full body of every out-of-diff helper or function newly called or swapped into this diff.
3. Uncapped: report EVERY verified material defect (correctness, broken invariants, silent coverage weakening, safety/deletion hazards, outcome drift) in one pass. Zero nits or style preferences.
4. Evidence-or-drop: every blocking finding must cite exact `file:line` and concrete mechanism.
5. Output: `VERDICT: PASS` or `VERDICT: FAIL`, followed by concise numbered findings (<= 12 lines per finding).
```

### Prompt Template — Mode 2 (`a2` Round 2 Scoped-Delta)

```text
Run a Neutral Scoped-Delta Round 2 verification on fix commit `<fix-sha>` (diff `<r1-sha>..<fix-sha>`).
Verify ONLY:
1. Each Round 1 finding below is genuinely resolved with no semantic loophole.
2. The fix diff itself introduces no new bug or regression (read any newly called out-of-diff helpers).
Do NOT widen scope or raise new issues in untouched code. Output `VERDICT: PASS` or `VERDICT: FAIL` concisely.

Prior Round 1 findings:
[Paste exact R1 findings]
```
