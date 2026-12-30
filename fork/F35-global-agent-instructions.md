# F35 Global Agent Instructions And Passive Rule Analytics

Status: active

## Outcome

Give an environment one versioned, cross-provider registry of user-configured behavioral rules (such as Optima Review Mode 1 auto-triggering) injected across Codex, Claude, Antigravity/ACP, OpenCode, Cursor, GitHub Copilot, Muse, and Pi, with strict `root-only` anti-recursion scoping, compact content-addressed turn provenance, and zero-diary passive thread-level analytics.

## Protected Decisions

- **F35-D1 (Thread-only root eligibility):** `scope: "root-only"` rules apply only when `isGlobalRuleRootEligible(thread)` returns `true` (ordinary user root threads and user forks). Delegated children (`subagent`, `delegatedFrom`), side chats, workflow steps/runs, `t3_thread_launch` / `create_threads` launches (`launchedFrom`), and agent-created MCP threads/forks (`createdBy === "agent" && creationSource === "mcp"`) are excluded. Eligibility never depends on per-turn message metadata such as `scheduledTaskId`.
- **F35-D2 (Codex 4,000-byte ceiling & delimiter safety):** Every single rule body is capped at `3,600` UTF-8 bytes and rejects T3 envelope/wrapper delimiters (`<t3_code_instructions>`, `</t3_code_instructions>`, `<user_request>`, `</user_request>`, `[T3 Code `, `<t3_global_rule`) at write, settings-load, and compile time. Rendered entries omit UI-only `title` and display `version`, stay `<= 4,000` UTF-8 bytes, and use stable per-rule Codex keys (`t3_code_global_rule_<id>`). Combined enabled budgets are `<= 6,000` bytes for `scope: "all"` (Claude `SubagentStart` headroom) and `<= 12,000` bytes / 12 rules overall.
- **F35-D3 (Fault-tolerant settings & dual-scope mutation):** `globalAgentInstructions` is omitted from `ClientServerSettingsPatch` and mutated only via dedicated RPCs requiring both `AuthSettingsWriteScope` and `AuthProvidersManageScope`. One malformed rule in `settings.json` is skipped on decode without triggering `parseFailure` and is re-attached on unrelated saves (`skipInvalidGlobalAgentInstructionRules` / `restoreSkippedGlobalAgentInstructionRules`).
- **F35-D4 (Compact truthful provenance & zero SQLite migration):** `OrchestrationV2ProviderTurn.globalRuleProvenance` records `{ bundleDigest, delivery }` (`injected | inherited_session | deferred_reload | skipped_command | not_landed`), with an explicit `"empty"` digest when zero rules apply. `GlobalRuleSnapshotStore` persists content-addressed bundle and rule snapshots at `stateDir/global-agent-instructions/snapshots.json` before a turn stamps the reference. Projections and client reducers carry `globalRuleProvenance` forward across turn updates while permitting explicit override (such as ACP `not_landed`).
- **F35-D5 (Safe live-session preservation):** Claude and Copilot defer reloading edited rules while background work, scheduled wakeups (`ScheduleWakeup`), session crons, `/loop`, active goals, open app calls, or listening servers are active, recording `delivery: "deferred_reload"` and surfacing a `"Global rules pending reload"` thread status line.
- **F35-D6 (Zero-diary passive analytics & read-only MCP):** Analytics joins turn provenance against `orchestration_v2_projection_*` via `readOnly` SQLite queries, uses root threads as primary unit, resets cohort purity only on new native sessions (never on compaction), decomposes friction counters, classifies mixed ask/skip text as `ambiguous`, resolves model family from `executedModel` (`UNKNOWN` when opaque), reports exploratory Wilson 95% intervals with `UNOBSERVED`/`LOW_SAMPLE` badges, and never auto-retires rules. Read-only MCP tools `t3_global_instructions_read` (omitting owner-only `signal` config) and `t3_global_instructions_analytics` expose inspection without granting agents a write tool. A read-only host overlap preflight warns when native provider dotfiles (`CLAUDE.md`, `AGENTS.md`, `GEMINI.md`) duplicate T3 rules.

## Module Roles

### Durable Fork Owners

- `packages/contracts/src/globalAgentInstructions.ts`
- `packages/provider-core/src/server/globalAgentInstructions.ts`
- `apps/server/src/globalAgentInstructions/GlobalRuleSnapshotStore.ts`
- `apps/server/src/globalAgentInstructions/GlobalAgentInstructionsService.ts`
- `apps/server/src/globalAgentInstructions/GlobalAgentRuleAnalyticsService.ts`
- `apps/server/src/mcp/toolkits/globalAgentInstructions/tools.ts`
- `apps/server/src/mcp/toolkits/globalAgentInstructions/handlers.ts`
- `apps/web/src/fork/GlobalAgentInstructionsSettings.tsx`
- `apps/web/src/fork/GlobalRulesPendingReloadLine.tsx`

### Mechanical Upstream-Facing Adapters

- `packages/contracts/src/settings.ts`, `packages/contracts/src/orchestrationV2.ts`, `packages/contracts/src/rpc.ts`, `packages/contracts/src/clientRpcPermissions.ts`
- `packages/shared/src/orchestrationV2Timeline.ts`, `packages/shared/src/serverSettings.ts`
- `packages/provider-core/src/server/ProviderAdapter.ts`, `packages/provider-core/src/server/orchestrationInstructions.ts`
- `apps/server/src/serverSettings.ts`, `apps/server/src/orchestration-v2/ProjectionStore.ts`, `apps/server/src/orchestration-v2/ProviderSessionManager.ts`, `apps/server/src/orchestration-v2/ProviderTurnStartService.ts`
- Provider adapters: `CodexAdapter.ts`, `ClaudeAdapter.ts`, `packages/provider-acp/src/server/adapter.ts`, `packages/provider-opencode/src/server/v2/adapter.ts`, `packages/provider-opencode/src/server/adapter.ts`, `packages/provider-cursor/src/server/adapter.ts`, `packages/provider-copilot/src/server/adapter.ts`, `packages/provider-muse/src/server/adapter.ts`, `packages/provider-pi/src/server/{adapter,mcpExtension,mcpExtensionSource,mcpInjection}.ts`
- Server transport/MCP/layers: `apps/server/src/auth/RpcAuthorization.ts`, `apps/server/src/observability/RpcInstrumentation.ts`, `apps/server/src/ws.ts`, `apps/server/src/server.ts`, `apps/server/src/mcp/McpHttpServer.ts`
- Client runtime & web settings: `packages/client-runtime/src/state/server.ts`, `packages/client-runtime/src/state/threadDetail.ts`, `apps/web/src/components/settings/SettingsPanels.tsx`, `apps/web/src/components/settings/settingsSearch.ts`, `apps/web/src/components/chat/useThreadLifecycle.tsx`

## Non-Ownership And Non-Integration Boundaries

- Does not add any SQLite migration to `ForkMigrationPlan.ts`.
- Does not modify the `delegate_task` MCP tool schema or add agent self-report fields.
- Never mutates user dotfiles (`CLAUDE.md`, `AGENTS.md`, `GEMINI.md`).
- Hard-enforces `scope: "root-only"` on T3-managed children, agent MCP forks/launches, and Claude `SubagentStart` native subagents; OpenCode v1 provider-launched native children receive `all`-scope rules only on T3-submitted follow-up prompts (not provider-initiated opening prompts); Codex native `spawn_agent` and ACP native subagents carry defense-in-depth header text only.

## Evidence

- `packages/provider-core/src/server/globalAgentInstructions.test.ts` (root eligibility matrix, delimiter rejection, ACP non-MCP delivery & replay strip, 4,000B worst-case Codex entry, content-digest stability).
- `apps/server/src/globalAgentInstructions/GlobalAgentInstructions.test.ts` (provenance carry-forward & `not_landed` override, dual-scope enforcement, malformed `settings.json` rule survival across unrelated saves, monotonic versioning across delete+recreate, ask/skip/ambiguous classification, model-family resolution, Wilson 95% CIs).
- `evals/global-agent-instructions/run.test.ts` (paired `--baseline` eval grader checks).
