# F37 Thread memory

An [agent](../docs/user/agents.md) is a thread with its own folder and no project, which upstream labels No project. The fork adds two behaviors: the label, and the `MEMORY.md` in that folder travels with every prompt. The thread keeps upstream's list, lifecycle, model, permissions, schedules and delegation.

## Protected decisions

### F37.D1 No agent record

T3 stores no agent type, profile, name, instructions or memory of its own. The thread is the identity and its folder is the state. Memory content, format and organization belong to the user and the agent.

### F37.D2 Which folder

[threadMemory](../apps/server/src/threadMemory/threadMemory.ts) reads `MEMORY.md` only when the turn runs in a direct child of the scratch root. A folder kept by **Turn into project** still qualifies, for every thread that runs directly in it. Project checkouts and worktrees never do, so a repository's own `MEMORY.md` is not sent. `isListedThreadLineage` excludes subagents, side chats and workflow steps, which can share a parent's folder.

The file must be a regular file inside that folder. A link elsewhere is refused, because the server can read files that a sandboxed agent cannot. A failed read tells the agent and never blocks the turn.

### F37.D3 Delivery

[Turn start](../apps/server/src/orchestration-v2/ProviderTurnStartService.ts) reads the file for each prompt. The rendered text stays within 4,000 UTF-8 bytes after escaping, cuts at a line end and says when it was cut. Plain messages carry it after the request. Attachments and possible skill mentions carry it as an inline prefix, which preserves suggestion filtering and skill arguments. Slash-leading messages skip it. The [ACP adapter](../packages/provider-acp/src/server/adapter.ts) drops the prefix when its skill rewrite produces a native command. Steers keep the running turn's context.

When the file is absent, the first prompt of each provider session explains how delivery works and leaves the choice to the user.

### F37.D4 Label

Clients call these threads **Agent**. The server keeps storing the scratch project as `No project`, because older clients compare that title. [scratchProjectTitle](../packages/client-runtime/src/state/scratchProjectTitle.ts) owns the name, and [projectEntities](../packages/client-runtime/src/state/projectEntities.ts) applies it where projects load. A scratch project the user renamed keeps its name. The handoff refusal "The No project folder could not be unpacked safely." keeps its text, because older peers match it.

## Evidence

- [Memory tests](../apps/server/src/threadMemory/threadMemory.test.ts) cover folder ownership, links, the byte limit and escaping.
- [Delivery tests](../apps/server/src/orchestration-v2/ProviderTurnDelivery.test.ts) compare the provider's prompt with the stored message.
- [Provider switch scenarios](../apps/server/stories/ProviderSwitch.story.ts) cover slash commands and a change of provider.
- [ACP tests](../apps/server/src/orchestration-v2/Adapters/AcpAdapter.test.ts) cover native skill dispatch.
