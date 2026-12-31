# Retired Fork Features

Date: 2026-10-09
Status: historical
Authority: none

## Intent

Record fork feature retirement decisions without creating a current product contract, compatibility promise, verification requirement, reconciliation input, or preservation obligation.

| Feature | Former title                                                    | Retirement reason                                                                       | Upstream disposition                                                                                                         |
| ------- | --------------------------------------------------------------- | --------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| F5      | Git surface isolation from draft ownership                      | The custom surface and ownership overlay no longer justify fork complexity.             | No fork replay or override. Accept current upstream behavior or absence during future reconciliation.                        |
| F7      | Local branch, worktree, and promotion workflow                  | The custom promotion workflow no longer justifies fork complexity.                      | No fork replay or override. Accept current upstream behavior or absence during future reconciliation.                        |
| F8      | Plan aware sidebar, settled lifecycle, and activity status cues | Generic sidebar and settlement behavior now carry the retained product needs.           | No fork replay or override. Accept current upstream behavior or absence during future reconciliation.                        |
| F10     | Codex model and binary selection                                | Upstream provider discovery and launch behavior now carry the retained product needs.   | No fork replay or override. Accept current upstream behavior or absence during future reconciliation.                        |
| F11     | Source control provider lane and publish workflow               | Generic source-control substrate now carries the retained product needs.                | No fork replay or override. Accept current upstream behavior or absence during future reconciliation.                        |
| F12     | Provider instance identity seam                                 | Generic provider-instance runtime behavior now carries the retained product needs.      | No fork replay or override. Accept current upstream behavior or absence during future reconciliation.                        |
| F13     | Connect and managed relay lifecycle                             | Connect and relay behavior no longer requires a fork preservation contract.             | No fork replay or override. Accept current upstream behavior or absence during future reconciliation.                        |
| F14     | Unified project context and inference dashboard                 | The custom project and inference surfaces no longer justify fork complexity.            | No fork replay or override. Accept current upstream behavior or absence during future reconciliation.                        |
| F26     | Collective resident runtime                                     | Runtime, quota, fanout, and swarm behavior are excluded from the accepted product line. | Retain deployed migration journal meaning under generic persistence authority only. Do not restore runtime behavior.         |
| F09     | Document Markdown and plan preview                              | The user accepted upstream rendered Markdown and retired the custom renderer.           | Accept upstream Markdown. Mermaid has its own retained F22 responsibility.                                                   |
| F15     | Durable web turn outbox                                         | The user explicitly retired the fork web outbox during upstream intake.                 | Accept ordinary upstream sending. Mobile outbox and prompt stash remain upstream-owned.                                      |
| F21     | Markdown document review                                        | The user dropped inline commenting for now.                                             | Remove rendered-document commenting and its exclusive draft/send state. Ordinary source and PR review remain upstream-owned. |
| F24     | Composer activity shelf                                         | Outbox-specific presentation retires with F15.                                          | Retained plan appearance belongs to the chat presentation outcome; no queue shelf is restored.                               |

These intake decisions do not authorize replay of the historical implementations. Source and product acceptance are tracked in the active intake ledger. Previously pending web outbox work requires an explicit disposition in the old client before that client's cutover; this record does not resend, acknowledge, delete or inspect any live work.

## F29 local voice

Retired by user approval during the latest upstream intake on 2026-09-25. Fork spoken replies, response-style steering, Pocket TTS proxy and catalog, device-local playback settings, and fork dictation customization are removed. Ordinary upstream input remains substrate. Existing external speech services are outside this source retirement. Historical records confer no replay obligation.

## Fleet production continuation

Retired by user instruction on 2026-10-09. Main assumes Fleet manager was never installed. The one-time `PERSIST.D8` continuation, Fleet journal identities, retirement evidence checks, native-session fingerprint guards, and their dedicated fixtures are no longer active application responsibilities. Upstream migration execution identities 79 through 82 remain stable. Historical deployment records remain evidence only; they do not require Fleet support to return in later builds.

## F25 message Board and F28 automatic liaison

Retired by user instruction on 2026-10-09. The environment-global message Board and automatic
subagent Board submitter are removed together, including client presentation, provider tools,
participation instructions, contracts, event handling, and dedicated storage. Ordinary explicitly
delegated subagents remain available through upstream orchestration. F25 and F28 create no active
replay, preservation, compatibility, or verification obligation. Historical reconciliation baselines
remain immutable evidence for their recorded revisions.

On upgrade, migration 83 deletes the retired posts, revisions, events, receipts, cursor, and
Collective tables. Supported migration journal identities remain evidence under the surviving
persistence owner. Fresh databases omit the retired schemas and migration bodies. This source
retirement does not inspect or migrate a running installation.

## F30 Poteto Mode and F31 nested threads

Retired by user instruction on 2026-11-09, during the upstream intake of `3e4d449308`. Poteto Mode's
`$poteto-mode` skill, composer toggle, send-formatter invocation and history display owner are
removed; ordinary sends no longer carry an invocation line, and older messages that do show it as
typed. Nested threads lose their optional `nestedUnderThreadId`, server validation, client grouping,
sidebar and palette presentation and mobile list grouping; every thread lists at top level, as older
peers already showed them. The field lived only in stored JSON payloads, with no column or migration; records that still
carry it decode with the key dropped, as `Orchestrator.retiredNesting.test.ts` proves. Neither feature
creates an active replay, preservation, compatibility or verification obligation.

## F36 persistent agent profiles

Retired by user approval on 2026-12-31. The profile catalog, its web and mobile editors, the four
profile RPCs, project cleanup, move warnings and named delegation are removed. `delegate_task` loses
`agentId` and `orchestrator_capabilities` loses `agents`. A saved `persistent-agents.json` stays on
disk and is no longer read. Threads that carry `persistentAgentId` decode with the key dropped, as
`Orchestrator.retiredNesting.test.ts` proves. F36 creates no active replay, preservation, compatibility
or verification obligation. [F37 thread memory](F37-thread-memory.md) owns the separately approved
replacement.
