# F36 Persistent agents

[Persistent agents](../docs/user/persistent-agents.md) let users name a project thread, save instructions and memory, and opt in to named delegation. The [architecture](../docs/internals/01_architecture.md) keeps all thread, run and permission decisions on existing T3 paths.

## Protected decisions

### F36.D1 Identity and edits

[AgentCatalog](../apps/server/src/persistentAgents/AgentCatalog.ts) owns the environment's versioned `stateDir/persistent-agents.json`. Each entry has a server-generated ID, immutable project, project-local name and home unique within that project, instructions, memory, delegation preference and revision. A serialized writer checks the expected revision, validates the entire replacement and uses the [shared atomic writer](../packages/shared/src/atomicWrite.ts) to sync and replace the file before publishing the in-memory indexes. The document limit is 1 MiB. On load failure, the server logs the problem and refuses catalog access and explicit child bindings. Ordinary threads can still run without a profile.

[Project cleanup](../apps/server/src/persistentAgents/AgentProjectCleanup.ts) subscribes to committed deletions before checking the catalog's project IDs against persisted tombstones. Deletion and validated saves share the same writer. A missing row alone cannot authorize erasure.

The [wire contracts](../packages/contracts/src/persistentAgents.ts) separate summaries from profile contents. The [permission map](../packages/contracts/src/clientRpcPermissions.ts) requires both `settings:write` and `providers:manage` for every profile RPC, including reads. WebSocket handlers call the service. MCP has no profile edit operation. [Catalog tests](../apps/server/src/persistentAgents/AgentCatalog.test.ts) exercise revision races, restart, failed writes and corruption independently of the transport. [RPC authorization tests](../apps/server/src/auth/RpcAuthorization.test.ts) check the destination grants.

### F36.D2 Home and model

[PersistentAgents](../apps/server/src/persistentAgents/PersistentAgents.ts) validates an existing user-created root in an active project. The shared home predicate filters thread shells in both pickers. Only the server checks the current project and authoritative thread record. A moved home receives no new context outside its project. Users can still clear memory or disable delegation with an unavailable home. Creating, relinking and re-enabling require an eligible home. Relinking preserves identity and leaves schedules attached to their original thread. Deleting the profile detaches all threads. A missing ID cannot bind to a later agent with the same name.

[The client editor](../packages/client-runtime/src/state/fork/persistentAgents.ts) scopes commands and drafts to one environment and project. [Web and desktop](../apps/web/src/fork/AgentsDialog.tsx) and [mobile](../apps/mobile/src/features/settings/SettingsAgentsRouteScreen.tsx) load summaries on demand. The sidebar, settings route and command palette provide entry points. [Service tests](../apps/server/src/persistentAgents/PersistentAgents.test.ts) exercise the project and projection services against in-memory SQLite to verify home eligibility and live model selection. [Command scenarios](../packages/client-runtime/stories/CommandPermissions.story.ts) exercise access and stale edits without a UI.

### F36.D3 Turn context

[The renderer](../apps/server/src/persistentAgents/agentContext.ts) supplies the same escaped JSON snapshot for save validation and delivery. The complete suffix fits in 4,000 UTF-8 bytes. [Turn start](../apps/server/src/orchestration-v2/ProviderTurnStartService.ts) reads the shared catalog by home ID or trusted child binding. Ordinary turns miss in memory without new storage reads. Plain messages carry the snapshot after the request. Attachments and possible skill mentions use the inline prefix to preserve suggestion filtering and skill arguments. Slash-leading messages skip delivery to keep command arguments intact. The [ACP adapter](../packages/provider-acp/src/server/adapter.ts) excludes the profile prefix when its skill rewrite produces a native command. Inline history stays in place. Steers keep the active turn's context. Native resume, compaction and command dispatch keep their existing semantics. The profile is independent of [global instructions](F35-global-agent-instructions.md), adapter settings and conversation history.

[Delivery tests](../apps/server/src/orchestration-v2/ProviderTurnDelivery.test.ts) replace the provider with a recorder and compare the actual prompt with the stored message. [Provider switch scenarios](../apps/server/stories/ProviderSwitch.story.ts) exercise delivery after a model change.

### F36.D4 Named delegation

[Named delegation](../apps/server/src/mcp/persistentAgentDelegation.ts) exposes opted-in names and IDs to local callers in the same project. Each new named request resolves the current home model through existing provider admission and the parent's access ceiling. The [orchestrator](../apps/server/src/orchestration-v2/Orchestrator.ts) checks the parent project and commits the binding with the child. Only the opaque ID travels in the app thread record. The command receipt governs retries. Disabling delegation suspends further profile delivery to children. Re-enabling resumes it.

[The MCP service tests](../apps/server/src/mcp/OrchestratorMcpService.test.ts) exercise replay and access limits. [Client dispatch](../apps/server/src/orchestration-v2/ThreadManagementService.test.ts), [forks](../apps/server/src/orchestration-v2/ThreadForkService.test.ts) and [native subagents](../apps/server/src/orchestration-v2/SubagentProjection.test.ts) exercise the boundaries that must exclude forged or inherited bindings. Keep those tests when replacing the corresponding command and projection adapters.
