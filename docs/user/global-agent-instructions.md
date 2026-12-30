# Global Agent Instructions

Global agent instructions let you define versioned behavioral rules once in Environment Settings and apply them consistently across every provider T3 Code drives (Codex, Claude, Antigravity/Gemini, OpenCode, Cursor, GitHub Copilot, Muse, and Pi).

## Managing Rules

Open **Settings → Threads → Global agent instructions** for an environment:

- **Stable ID & Version:** Each rule has a short slug ID (such as `optima-mode1`) and a monotonically increasing version number. Editing the rule body or scope increments the version; renaming the title or toggling the rule on/off keeps the current version.
- **Scope (`root-only` vs `all`):**
  - `root-only` applies only to top-level user threads and ordinary user forks. Delegated tasks, side chats, workflow steps, and agent-launched threads do not receive `root-only` rules, preventing recursive review or delegation loops.
  - `all` applies to both top-level threads and delegated/subagent contexts.
- **Size Limits:** Each rule body is capped at 3,600 UTF-8 bytes so rendered rules stay within provider context limits without silent truncation. Enabled `all`-scope rules share a 6,000-byte budget, and total enabled rules share a 12,000-byte budget across up to 12 enabled rules.
- **Live Session Safety:** Editing a rule never kills active background tasks, scheduled wakeups, session crons, or listening servers. Affected sessions finish their live work and show a **Global rules pending reload** status line until they reload cleanly when idle.

## Native Dotfile Cutover

T3 Code checks standard native provider instruction files (`CLAUDE.md`, `AGENTS.md`, `GEMINI.md`) read-only and warns you if they contain overlapping rule terms. T3 Code never edits your dotfiles automatically—retire duplicate copies manually (and remove auto-trigger directives from skill descriptions if you want T3 Code to own the trigger rule) before relying on on/off or version comparisons.

## Passive Rule Analytics

Click **Passive analytics** in **Global agent instructions** to inspect how rules perform using T3 Code's own thread and delegation history—without asking agents to self-report:

- **Cohorts by content digest:** Reverting a rule back to an earlier body rejoins that content's cohort. Threads whose active rule changed mid-session are separated into **Mixed-history threads** so they do not contaminate clean cohorts.
- **Honest small-sample reporting:** Rates show raw thread counts with exploratory 95% Wilson intervals and `UNOBSERVED` / `LOW_SAMPLE` badges. True recall is explicitly marked `UNOBSERVED`.
- **Decomposed friction & overhead:** Explicit user skips, stops during delegated work, child cancellations, rollbacks, and full multi-round child latency/token/cost overhead are reported separately alongside clickable links to the underlying threads.
- **No automatic deletion:** Analytics never auto-disables or deletes your rules.
