# Upstream intake 2026-12-07

Date: 2026-12-07
Branch: `intake/upstream-20261207`, a two-parent merge of upstream `a154aa7192` onto the fork base `ddd3f0a00d`
Status: verified source, local only; origin publication, staging and production activation each need separate authorization
Commit policy: [repository commit policy](../governance/commit_policy.md)

Delivery uses the repository-local [solo vertical delivery workflow](../.codex/skills/solo-vertical-delivery/SKILL.md) and its [ledger format](../.codex/skills/solo-vertical-delivery/references/ledger.md). [F18](../fork/F18-protected-onboarding-and-workstream-ledgers.md) owns this implementation record; [F19](../fork/F19-repository-delivery-skills-and-commit-effects.md) owns the workflow link and Commit Effects. The controlling reconciliation record is `.plans/upstream-intake-20261207.md`, which is gitignored; it creates no product requirements.

## Objective baseline

Take upstream main through `a154aa7192` onto the revision production host and desktop run, preserve every protected fork outcome, the thread canvas (F32), page state (F33) and Workspace Canvas (F34), and keep fork persistence lineage authoritative. Acceptance requires the full repository gates on the final tree. Upstream remains read-only and origin is the only publication target.

## Source requirements

| Source boundary                                                                 | Exact revision                             |
| ------------------------------------------------------------------------------- | ------------------------------------------ |
| First parent (origin/main `3f1cc17d59` plus `3e5438f795` and `ddd3f0a00d`)      | `ddd3f0a00dcb93a4aa05dc22c74e8c6a30fcd93f` |
| Upstream target (`upstream/main`, incorporated release `0.1.14`), second parent | `a154aa719262b714f65e043f020516cfb3764ef1` |
| Merge base (upstream `v0.1.11`, the 20261122 intake target)                     | `dd19bce823d833b5612fd74851d50047e65347fa` |

The 4,233-commit upstream range merged with 389 conflicted paths: 289 content, 99 modify/delete (71 deleted by the fork, 28 deleted upstream) and 1 add/add. All 389 were resolved with no conflict markers left.

## Integration decisions

The selected workflow is merge and repair.

- Upstream migrations `109`-`133` append in source order at fork IDs `133`-`157` through `ForkMigrationPlan.ts`, in both the mainline and the released `114_QueuedTurnInputIndexJsonValid` lineage. `Migrations.ts` stays mechanical. `ForkMigrationContinuation.test.ts` proves continuation from a fork-132 database. A runtime built before fork migration 133 rejects 133-157, so binary rollback across this intake needs the pre-upgrade database.
- `INCORPORATED_UPSTREAM_RELEASE` is `0.1.14`, so provider compatibility ranges read against the release this build lands.
- Node `26.14.0` (upstream `43c58fae01`) and pnpm `12.26.0` follow upstream's `engines` and `packageManager`. The server Dockerfile digest, the [F20 spec](../fork/F20-origin-server-image.md) and the server image safety scripts are repinned to them.
- T3 Connect is not supported. Upstream's headless-host approval (`370da66dec`), connect-to-every-machine (`6ae7dc6141`), new-device sign-in notice (`ece5f21b17`), device approval coordinators and Connect settings are not adopted; their client-runtime `connect-device-notices` export and server `runHostEnrollment` poller are removed. F17 external Admin stays the device authority, and Connect schema migrations are kept for parity only. `apps/mobile-nitro` is not carried, because it is a trial client that depends on T3 Connect.
- Host-alias origins stay strict under F06: repositories cloned through a host alias (`altssh.gitlab.com`, `ssh.bitbucket.org`) or linked through `*.visualstudio.com` show no linked PRs.
- F06 exact-origin authority covers upstream's new source-control fixes, Workflows, moved threads and tracked folders. Linear and upstream's standalone Jira tracker (`5340fcfc5f`) are registered as upstream registers them; neither is bound to a git origin, so F06 does not apply to them. Repository identity stays on origin's effective fetch URL, and multi-repository projects read and change PRs on each tracked folder's own origin. Cursor Origin stays deleted and TanStack Source stays out of the registered drivers.
- Fork-deleted service, install, update, uninstall, boot service, pinned runtime, npm release, update track switch and install-script modules, `GitHubStarPrompt`, `Migrations.test.ts`, `reconcileV2PreviewMigration.test.ts` and the fork-deleted workflows stay deleted; upstream's new workflows are not adopted.
- Agent feedback keeps its migrations, and reporting stays off (`FeedbackOffError`).
- Upstream translations are accepted; fork strings stay English.
- User docs audit done: `docs/user` describes only what the fork ships, with T3 Connect, guest links, mobile notifications, TanStack Source and agent feedback reporting shown as absent, and upstream's environment naming, often-offline machines, thread moves between machines and MCP Events restored.
- Upstream's deleted-thread purge (`91f0b32e2d`, #42119) is accepted: deleting a thread clears its conversation content, legacy v1 transcript and title, and a one-time sweep purges threads deleted before the upgrade.

Accepted upstream lanes: Workflows workspace (`b338d3de25` and follow-ups); the numbered `docs/internals/` and `docs/operations/` restructure; thread moves between projects and missing-folder recovery (`cb1ea9a213`), indefinite snooze (`f875d2ab53`), history prefetch (`db11a56cfa`) and provider startup steps (`ff6b10e0a0`); the mobile and web performance waves, search, read-aloud, voice, EPUB, terminal and preview fixes; the provider runtime wave (Cursor, OpenCode, Pi, Grok, ACP, Codex, Claude, Muse, Fx); source-control provider fixes for GitHub, GitLab, Azure DevOps, Forgejo, Bitbucket and GitCafe.

| Feature                                             | Decision        | Treatment                                                                                                          |
| --------------------------------------------------- | --------------- | ------------------------------------------------------------------------------------------------------------------ |
| PERSIST                                             | override        | Upstream 109-133 at fork 133-157 in both lineages; `ddd3f0a00d` released-history selection kept                    |
| F01                                                 | override        | Exact-origin release metadata; installers and npm launchers excluded                                               |
| F02, F03, F04, F22, F23                             | replay          | Omarchy theme, screenshot capture, authored whitespace, Mermaid fences, preview new/close/reopen on upstream seams |
| F06                                                 | override        | Exact origin for Git, PR, issue, CI, tracked folders and moved threads; Linear and Jira registered as upstream     |
| F16                                                 | replay          | Standalone Code identity and launcher admission                                                                    |
| F17                                                 | override        | External Admin authority; four MCP endpoints; Connect approval off; 30-second admission grace                      |
| F18, F19                                            | accept + replay | Fork onboarding docs and ledgers                                                                                   |
| F20                                                 | override        | Server image repinned to Node 26.14.0 and pnpm 12.26.0                                                             |
| F27                                                 | replay          | T3 Thread shell, ticket admission and creation surface                                                             |
| F32, F33, F34                                       | replay          | Canvas, page state and Workspace Canvas adapters in `ChatView`, timeline, composer, right panel and side thread    |
| sidebar-project-activity, thread-conversation-order | replay          | Shared client-runtime owners                                                                                       |
| chat-and-draft-presentation                         | replay          | Composer geometry and presentation on upstream's design                                                            |

## Fork invariants verified on the final tree

1. Upstream migrations `109`-`133` run at fork IDs `133`-`157`, and the settings upgrade journal lists them.
2. `FeedbackOffError` keeps agent feedback off; Cursor Origin and TanStack Source stay out of the registered drivers; Linear and Jira are registered standalone trackers, as upstream registers them.
3. `/mcp` admits only an orchestration-capable credential (F17).
4. Pull request reads and mutations resolve the project's or tracked folder's exact origin (F06).

## Gate repairs

Source repairs found by the gates:

- `PullRequestService.requireProject` picked `supported[0]`, so a multi-repository project resolved every PR to its first tracked origin. It now picks the supported entry whose repository and host match the request, falling back to the first.
- Upstream's check-log and check-rerun tools called providers without the origin locator. GitLab binds every hosted call to it, so these tools always failed there, and a GitLab rerun invalidated cached reads under the caller's repository rather than the origin's. `PullRequestService` now passes the origin locator to check reads, logs and reruns, and GitLab's `getCheckLogs` and `rerunChecks` bind to the origin like its other hosted calls.
- The `expectedHeadSha` head read before a merge or review (`pinnedHead`) now passes the origin locator; without it GitLab, Azure and Bitbucket refused, so in-app Merge and Submit review failed there.
- Bitbucket origin host parsing accepts any scp user (`alice+ci@bitbucket.org:…`), as upstream's remote parsing now does; it had refused users outside `[a-zA-Z0-9._-]`.
- F23 preview shortcuts follow upstream's focus rules: refresh, focus URL and zoom act only on a focused browser surface, and Find only where a panel answers it (`isPanelFindAvailable`). The replay had claimed them for any focused right panel, which took Mod+R and Mod+L from the app on the pull request and Diff panels.
- `RepositoryIdentityResolver` drops upstream's configured-URL preference (`insteadOf` shorthands), which the F06 call site never fed; identity keeps the fetch URL `git remote -v` reports, which exact-origin mutation checks also read.
- Thread list settled rows use the shared `createMemoizedSettledThreadSorter`, which now sorts by conversation order (thread-conversation-order); the mobile copy of the memoizer is removed, and partitioned sections are no longer re-sorted.
- The fork's Forgejo exact-origin refusals label their error with `fj`; upstream's command union replaced `tea` with `gt`.
- HTML render and canvas preview call upstream's new `prepare(html, localImages)` and `preview({ localImages })` signatures; canvas preview keeps local images off.
- `server.ts` and two peer test layers split their `Layer` pipes, because `.pipe` is typed only up to 20 steps.
- Fork strings use GT tagged templates (`gt\`…\``, `msg\`…\``, `plural`/`part`), the form upstream's extractor reads.
- Code orphaned by fork exclusions is removed or made local (knip):
  - The Connect host enrollment poller and `hostReported`, the `connect-device-notices` export and the update-everything `trackSwitch` field are deleted.
  - `scripts/generate-release-notes.ts` is deleted; only upstream's `release.yml`, which the fork does not adopt, calls it.
  - `isPreviewEditingShortcut`, `isLinkedLocally`, `T3_CLI_COMMANDS` and `awaitDetachedSpawn` lose exports whose only importers are excluded upstream modules.
- `release-workflow-safety.ts` carries the digests, allowed actions and run lines of the fork-kept workflows that upstream changed.
- Unused imports and one over-long comment left by conflict resolution are removed (lint).

Test repairs, behavior unchanged:

- F06 exact origin: upstream cases that select non-origin remotes or a non-origin PR repository are removed or rewritten with an F06 note in `handlers.test.ts`, `PullRequestService.test.ts`, `Orchestrator.pull-request-fold.test.ts`, `PullRequestSyncReactor.test.ts`, `RepositoryIdentityResolver.test.ts` and `SourceControlProviderRegistry.test.ts`. `GitManager.test.ts` follows upstream's `notDrafted` reason, and the `originAutoPull` mock gains `readStatusRefreshRefs`.
- F06 source-control packages: GitLab's cross-host MR URL token case and fork-as-origin `createsChangeRequestsIn` case are removed with F06 notes (the fork's GitLab provider leaves that method out). Host-alias origins (`altssh.gitlab.com`, `ssh.bitbucket.org`, Azure `*.visualstudio.com` links for a `dev.azure.com` origin) admit no PR on the other host. GitLab's relative-root jobs case, GitHub's create-refusal case and Forgejo's `gt` checkout case name their origin; GitLab retries expect the explicit `--hostname`. Fork Azure cases follow upstream's 120-second `AZ_TIMEOUT_MS` and joined `--source-branch=`/`--repository=` options. Forgejo's `tea` timeout case, which upstream deleted with `tea`, is deleted.
- Upstream's TanStack Source companion-link fold case in `threadPullRequests.test.ts` is removed with an F06 note; TanStack Source is not a registered definition.
- OpenCode MCP registration expects the fork's `t3-code-pull-requests` endpoint (F17).
- Web: composer screenshot and launcher tests stub upstream's `getLocalEnvironmentEnabled` and `getLocalEnvironmentBootstraps` bridge methods, and their paste fake carries `types` and the clipboard reader upstream's `onPaste` now receives; the right panel store test expects version 17.
- The compact shell wire fixture carries the fork's `latestAssistantResponseAt` and `latestPublishedResponseAt` shell fields.
- `GitVcsDriverCore.test.ts` runs git with `GIT_CONFIG_GLOBAL=/dev/null` and `GIT_CONFIG_NOSYSTEM=1`; this host's global `core.hooksPath` leaked into its fixtures.
- F17: MCP route fixtures send an orchestration-capable credential; auth and wire fixtures carry `clientId` and `authorityClass`, and the WebSocket mock answers `assertClientAdmission`.
- Persistence: the settings upgrade journal lists 133-157; `ProjectionMaintenance.ts` is a declared legacy-table reader; projection and foundation fixtures provide `NodeCrypto` digests.
- Server route fixtures mock upstream's new services (Workflows, WorkspaceFolders, ThreadHandoff, HandoffImport, ThreadImportService, HostResources, McpSignIn, MilestoneHub) and the fork's canvas, Workspace Canvas and page state stores.
- Thread list tests follow conversation order: no host becoming ready offers manual reordering.

## Gate evidence

Every gate ran with `NODE_ENV`, `ELECTRON_RUN_AS_NODE` and every `T3CODE_*` variable unset, `TMPDIR=/tmp`, `umask 022`, and Node `26.14.0` first on `PATH`. Under the agent shell's `002` umask, the T3 Thread release script tests (`thread-prepared-release`, `thread-launcher`, `install-linux-thread`, `install-linux-production-topology`) fail because the release launcher refuses group-writable directories; they pass under `022`. Typecheck ran at concurrency 1; at concurrency 2 this host's memory limit killed it. These gates ran before `apps/mobile-nitro` was removed, so their counts include it.

| Gate                                                                 | Result                                                                                                                                       |
| -------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm fmt:check`                                                     | pass, 9,386 files                                                                                                                            |
| `pnpm lint`                                                          | exit 0, 59 warnings, 0 errors                                                                                                                |
| `pnpm typecheck` (concurrency 1)                                     | exit 0, 45/45 tasks                                                                                                                          |
| `pnpm test` (`vp run -r --concurrency-limit 1 test`)                 | exit 1: 40/41 workspace tasks, 2,412 test files, 21,096 passed, 14 skipped, 1 failed (host-only, below)                                      |
| `vp run knip:check`                                                  | exit 0                                                                                                                                       |
| `pnpm test` on `36df8c1b1e` (`vp run -r --concurrency-limit 1 test`) | 40/40 workspace tasks, 2,355 test files, 20,860 passed, 14 skipped, 3 failed: the host-only Antigravity case and two web load flakes (below) |
| `pnpm test:release-safety`                                           | pass (release and server image workflow safety)                                                                                              |
| `pnpm lint:mobile`                                                   | not run: `ktlint` and `detekt` are not installed on this host (exit 1 before analysis); SwiftLint also absent                                |

Within the test gate, the server ran 592 files with 6,831 passed and 12 skipped, web 638 files with 4,899 passed, mobile 2,274 and desktop 744.

The final run on `36df8c1b1e`, after `apps/mobile-nitro` was removed, covered every workspace: `vp run` stops at the first failed task, so `apps/server`, `apps/desktop` and `apps/mobile` ran in follow-up filtered runs with the same environment. Server ran 592 files with 6,831 passed and 12 skipped, web 638 files with 4,897 passed, mobile 2,274 and desktop 744. Its web failures, `Sidebar.search.browser.test.tsx` "keeps the search query and results after opening a result" (fill timeout) and `MermaidVisibleDiagram.browser.test.tsx` "keeps the reading position when a diagram above the viewport changes height", passed when rerun alone (2 files, 5 tests).

The one failure in both runs is `apps/server/src/provider/Drivers/AntigravityDriver.test.ts` "shows a missing Node.js runtime on the provider instead of asking for the API key". The test and driver are identical to upstream `a154aa7192`; it fails only because this host's `$HOME/.local/bin/node` symlink gives the driver a Node.js runtime the test expects to be missing.

A default-concurrency `pnpm test` run failed only on load: with a load average near 30 on 16 cores, four web tests (`clientPersistenceStorage`, `fork/useThemeSystemTheme`, `main`, `KeybindingsSettings.browser`) hit the 15-second project timeout. Each passed in the single-task run above. `Sidebar.search.browser.test.tsx` "keeps the search query and results after opening a result" failed once in a workspace-by-workspace run with a 176 ms click timeout and passed alone and in the gate run.

## Validate

- Validate: installed desktop and server image runtime acceptance; this intake ran source gates only.
- `pnpm lint:mobile` was not run on this host; it is non-blocking for this intake.

## Commit Effects

If applied, this commit lands upstream T3 Code through `a154aa7192` (release `0.1.14`) on the fork base, including migrations 109-133 at fork IDs 133-157, Workflows, the docs restructure, thread moves and indefinite snooze, the mobile and web performance waves and the provider runtime wave on Node 26.14.0 and pnpm 12.26.0, while keeping exact-origin identity, fork persistence lineage, external Admin authority with T3 Connect off, the thread canvas, page state, Workspace Canvas, disabled agent feedback and registry-free launch.
