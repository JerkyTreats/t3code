# Upstream intake 2026-12-11

Date: 2026-12-11
Branch: `intake/upstream-20261211`, a two-parent merge of upstream `6f0548e995` onto the fork base `a7e2278e6d`
Status: verified source, local only; origin publication, staging and production activation each need separate authorization
Commit policy: [repository commit policy](../governance/commit_policy.md)

Delivery uses the repository-local [solo vertical delivery workflow](../.codex/skills/solo-vertical-delivery/SKILL.md) and its [ledger format](../.codex/skills/solo-vertical-delivery/references/ledger.md). [F18](../fork/F18-protected-onboarding-and-workstream-ledgers.md) owns this implementation record; [F19](../fork/F19-repository-delivery-skills-and-commit-effects.md) owns the workflow link and Commit Effects. The controlling reconciliation record is `.plans/upstream-intake-20261211.md`, which is gitignored; it creates no product requirements.

## Objective baseline

Take upstream main through `6f0548e995` onto fork main, preserve every protected fork outcome, the thread canvas (F32), page state (F33) and Workspace Canvas (F34), and keep fork persistence lineage authoritative. Acceptance requires the full repository gates on the final tree. Upstream remains read-only and origin is the only publication target.

## Source requirements

| Source boundary                                                                 | Exact revision                             |
| ------------------------------------------------------------------------------- | ------------------------------------------ |
| First parent (fork `main`)                                                      | `a7e2278e6df95c74176bdc5c74697a7f6b962004` |
| Upstream target (`upstream/main`, incorporated release `0.1.15`), second parent | `6f0548e995275a0d32598a5a1f4245219ff31aba` |
| Merge base (the 20261207 intake target, release `0.1.14`)                       | `a154aa719262b714f65e043f020516cfb3764ef1` |

The 1,271-commit upstream range merged with 354 conflicted paths: 98 content and 256 modify/delete (253 deleted by the fork, 3 deleted upstream). All 354 were resolved with no conflict markers left.

## Integration decisions

The selected workflow is merge and repair.

- Upstream migrations `134_RefreshLinkLabelSearchText` and `135_ScheduledTaskGateScript` append at fork IDs `158` and `159` through `ForkMigrationPlan.ts`, in both the mainline and the released `114_QueuedTurnInputIndexJsonValid` lineage. `Migrations.ts` stays mechanical. `ForkMigrationContinuation.test.ts` and the upstream 134 test prove continuation from a fork-157 database: the journal ends at 158-159, `scheduled_tasks.gate_script` exists, and stale link-label `search_text` is re-indexed. A runtime built before fork migration 158 rejects 158-159, so binary rollback across this intake needs the pre-upgrade database.
- `INCORPORATED_UPSTREAM_RELEASE` is `0.1.15`, the latest upstream release inside the landed range.
- Node `26.14.0` and pnpm `12.26.0` are unchanged upstream; the Dockerfile digest, the [F20 spec](../fork/F20-origin-server-image.md) and the image safety scripts keep their pins.
- T3 Connect is not supported.
  - Not adopted: first-run desktop sign-in to T3 Connect (`337024ecfd`), waking backed-off Connect hosts on discovery (`15a75a3aab`), rechecking Connect hosts on app return (`57a9002ae4`), and the client flow that pairs directly over T3 Connect (`3520bf5c44`: web and mobile onboarding, environment routes, client-runtime connection catalog, onboarding, registry and routes).
  - The server and contracts keep `3520bf5c44`'s binding support; `ServerEnvironment` does not advertise `sessionKeyPairing`, because the fork serves no pairing-link creation route.
  - F17 external Admin stays the device authority, and Connect schema migrations are kept for parity only. `apps/mobile-nitro` stays deleted, and the lint config and legacy mock allowlist no longer name it.
- Upstream folded type checking into type-aware Oxlint (`typeAware`, `typeCheck`) and removed the per-package `typecheck` scripts. The fork's root `lint` runs `effect-tsgo vp lint --report-unused-disable-directives`; `typecheck` runs `effect-tsgo vp lint`, then each package's own `typecheck`, which only `apps/thread` keeps.
- Fork suppressions use upstream's `oxlint-disable[-next-line] effecttsgo/<rule> -- <reason>` form (`t3code/require-suppression-reason`). Fork test files that use module mocks join `oxlint-plugin-t3code/legacy-mock-soup-allowlist.json`; entries for files the fork does not carry are removed.
- Thread groups (beta) are adopted alongside thread-conversation-order: a group lists at its most recent thread in conversation order, its threads stay out of Working, and dragging a group heading does nothing. `docs/user/thread-sidebar.md` says so.
- The subagents right-panel surface is adopted; the thread canvas shows no card for it.
- F06 exact-origin authority is unchanged: identity reads origin's effective fetch URL, multi-repository projects use each tracked folder's origin, host-alias origins stay strict, Linear and Jira stay registered as upstream registers them, and Cursor Origin and TanStack Source stay out of the built-in drivers.
- Agent feedback stays off (`FeedbackOffError`). Fork-deleted service, install, update and npm-release modules and the fork-deleted workflows stay deleted; no new upstream workflow is adopted.
- Upstream translations are accepted; fork strings stay English.
- User docs audit done: `docs/user` drops the T3 Connect first-run sign-in and the custom-frontend Connect sign-in section, and describes fork thread group order.

Accepted upstream lanes: thread groups, the subagents right-panel tab, thread pop-out windows, ask-in-side-chat from a selection, custom desktop frontends, Story testing and the mock-soup test prune (`fe5a0bc67c`), Effect rules in Oxlint (`67f96926f1`), thread moves with Git LFS and subagent branches, the voice settings redesign, scheduled task gate scripts, link-label search re-indexing, and the provider, mobile and web fix waves.

| Feature                                             | Decision        | Treatment                                                                                           |
| --------------------------------------------------- | --------------- | --------------------------------------------------------------------------------------------------- |
| PERSIST                                             | override        | Upstream 134-135 at fork 158-159 in both lineages                                                   |
| F01                                                 | override        | Exact-origin release metadata; installers and npm launchers excluded                                |
| F02, F03, F04, F22, F23                             | replay          | Omarchy theme, screenshot capture, authored whitespace, Mermaid fences, preview new/close/reopen    |
| F06                                                 | override        | Exact origin for Git, PR, issue, CI and tracked folders; Linear and Jira registered as upstream     |
| F17                                                 | override        | External Admin authority; Connect sign-in, host wake and direct Connect pairing off                 |
| F18, F19                                            | accept + replay | Fork onboarding docs and ledgers                                                                    |
| F20                                                 | override        | Server image pins unchanged (Node 26.14.0, pnpm 12.26.0)                                            |
| F27                                                 | replay          | T3 Thread shell; `apps/thread` keeps its own type check                                             |
| F32, F33, F34                                       | replay          | Canvas placement in the selection toolbar, sidebar menu and side chat; page state; Workspace Canvas |
| sidebar-project-activity, thread-conversation-order | replay          | Shared client-runtime owners; thread groups list at their most recent member                        |
| chat-and-draft-presentation                         | replay          | Composer geometry with upstream's footer mode controls and floating notice                          |

## Fork invariants verified on the final tree

1. Upstream migrations `134`-`135` run at fork IDs `158`-`159`, and the settings upgrade journal lists them.
2. `FeedbackOffError` keeps agent feedback off; Cursor Origin and TanStack Source stay out of the built-in drivers.
3. `apps/mobile-nitro` is absent and no conflict marker remains.
4. The Welcome page opens straight to agent setup, with no T3 Connect sign-in step.

## Gate repairs

Source repairs found by the gates:

- Upstream's `IdAllocator.layer` now requires `SecureRandom`; fork test layers provide `NodeCrypto` to it.
- `ws.ts` and `PageStateStore.ts` log the cause before mapping an error (`t3code/require-error-cause`).
- Azure DevOps pull request resolution uses `Effect.zipWith` (`flat-map-map-to-zip-with`).
- `release-workflow-safety.ts` follows upstream's CI: the `ci-changes` action digest, `vpr check`, the apt-retry build and test steps, agent-device `0.22.0`; the retired typecheck digests and `vpr typecheck` leave the allowlist.
- Unused imports left by conflict resolution are removed (`server.ts`, the TanStack driver definition, `threadListV2.ts`).
- `agentContextBudget.json` records the measured agent context: Claude system append 9,541 bytes (was 9,617), Codex additional context 11,343 bytes (was 11,203), MCP tool list 75,902 bytes (was 74,978). The evals in `evals/README.md` were not run.

Test repairs, behavior unchanged:

- Migration journal tests (`ForkMigrationContinuation`, `ForkMigrationHistory`, `ForkMigrationPlan`, `ForkMigrationUpgrade`, `ForkMigrationUpstream81To108`, `055_OrchestrationV2`, `ProjectSettingsUpgrade.integration`) list 158-159; the upstream 134 test runs at fork IDs 157-158.
- The upstream auto_vacuum import test in `initializeV2Database.test.ts` seeds a fork migration journal, which the fork loader requires of a populated V1 file.
- `EnvironmentAuth.test.ts` calls upstream's `revokeSession`; `ws.test.ts` gives its scratch session `clientId` and `authorityClass` (F17).
- `fork/originAutoPull.test.ts` mocks upstream's `autoPullDefaultBranch`; `DesktopClerk.test.ts` mocks `showItemInFolder`; composer intake tests stub `readPendingAttachmentCount` and screenshot capture.
- `ThreadLaunchService.test.ts` provides the replay orchestrator with `Layer.provide`, as upstream does. Re-exporting it with `Layer.provideMerge` let the replay harness's empty `TextGeneration` mock replace the test's branch-name generator, so seven worktree launch cases hung.
- F17: `AcpAdapterV2.test.ts` fixtures list the `orchestration` capability, which the fork's split endpoints attach per capability, and the skipped-MCP cases expect the `t3-code-preview` and `t3-code-pull-requests` endpoints.
- F06: the `VcsStatusBroadcaster` overlapping-pull fixture tracks `origin/main` instead of a local `upstream` branch; upstream's Cursor Origin and TanStack Source rows in `promptLinks.test.ts` and its companion-checkout case in the TanStack definition test are dropped.
- Thread-conversation-order: the mobile settled-paging group case gives threads creation times; upstream's order-key group moves and keep-in-place Working cases are dropped.
- Web `previewRuntime.native.test.ts`, desktop `preload.test.ts` and `DesktopAppStandalone.test.ts` mock upstream's `localEnvironmentIdAtom`, build-time `__T3CODE_BUILD_CONNECT_CONFIG__` and `DesktopCustomFrontend`.

Coverage removed upstream: `fe5a0bc67c` deleted `ProviderTurnStartService.test.ts`, which held the fork case "delivers canvas changes with the turn and marks them seen once accepted". No replacement exists on this tree.

## Gate evidence

Every gate ran with `NODE_ENV`, `ELECTRON_RUN_AS_NODE` and every `T3CODE_*` variable unset, `TMPDIR=/tmp`, `umask 022`, and Node `26.14.0` first on `PATH`.

| Gate                                                 | Result                                                                                                                |
| ---------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| `pnpm fmt:check`                                     | pass, 8,968 files                                                                                                     |
| `pnpm lint`                                          | exit 0, 0 errors, 0 warnings                                                                                          |
| `pnpm typecheck`                                     | exit 0, 3/3 tasks (type-aware lint and `apps/thread`)                                                                 |
| `pnpm test` (`vp run -r --concurrency-limit 1 test`) | 39 workspace tasks, 2,368 test files, 21,489 passed, 15 skipped, 3 failed: 2 host-only cases and 1 load flake (below) |
| `vp run knip:check`                                  | exit 0                                                                                                                |
| `pnpm test:release-safety`                           | pass (release and server image workflow safety)                                                                       |
| `pnpm lint:mobile`                                   | not run to completion: `ktlint` and `detekt` are not installed on this host (exit 1 before analysis)                  |

`vp run` stops at the first failed task. It ran 28 tasks and stopped at `packages/provider-pi`; the 11 remaining workspaces (`client-runtime`, `provider-acp-registry`, `provider-cursor`, `provider-fx`, `provider-kiro`, `provider-muse`, `provider-opencode`, desktop, mobile, web, server) ran one at a time with `pnpm test` in the same environment. Server ran 608 files with 6,680 passed and 13 skipped, web 653 files with 5,406 passed, mobile 2,298 and desktop 771.

- `apps/server/src/provider/Drivers/AntigravityDriver.test.ts` "shows a missing Node.js runtime on the provider instead of asking for the API key" is the known host-only case: this host's `$HOME/.local/bin/node` symlink gives the driver a Node.js runtime the test expects to be missing.
- `packages/provider-pi/src/server/driver.test.ts` "does not offer `pi update --self` for a package-managed standalone release behind a wrapper" is identical to upstream and host-only: the maintenance resolver finds `$HOME/.local/bin/mise` and spawns `mise which pi` through the test's fake spawner, which never exits, and its probe timeout never fires under `TestClock`. With `$HOME/.local/bin` removed from `PATH` the package passes, 190/190.
- `apps/web/src/components/chat/ChatComposer.launcher.browser.test.tsx` "keeps launcher pending through provider readiness while capture is preparing" failed once in the workspace run and passed alone (9/9); it passed in the previous full web run.

## Validate

- Validate: installed desktop and server image runtime acceptance; this intake ran source gates only.
- Validate: canvas delivery on turn start has no test after upstream's prune; restore it as a replay-harness story with a `ThreadCanvasStore` that reports a change.
- Validate: the agent context grew by 140 bytes (Codex) and 924 bytes (MCP tool list); run the evals in `evals/README.md` that cover agent instructions and MCP tool descriptions.
- `pnpm lint:mobile` was not run on this host; it is non-blocking for this intake.

## Commit Effects

If applied, this commit lands upstream T3 Code through `6f0548e995` (release `0.1.15`) on the fork base, including migrations 134-135 at fork IDs 158-159, thread groups, the subagents panel, thread pop-outs, custom desktop frontends and type checking inside Oxlint, on Node 26.14.0 and pnpm 12.26.0, while keeping exact-origin identity, fork persistence lineage, external Admin authority with T3 Connect off, the thread canvas, page state, Workspace Canvas, disabled agent feedback and registry-free launch.
