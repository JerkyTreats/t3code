# F40 Cross-project delegation

`delegate_task` can run a local child in another project through `target.projectId`. An [agent](../docs/user/agents.md) has no project of its own, so this is how it gets project work done.

The dispatch is a port of upstream commit `239a525416` from the open pull request that adds Leads. It keeps upstream's field names. **When upstream merges the same dispatch, take upstream's version and keep only F40.D2.** The Lead role and that commit's pull-request watching are left out.

## Protected decisions

### F40.D1 The child belongs to the destination

[delegateTask](../apps/server/src/mcp/OrchestratorMcpService.ts) resolves models, settings and folders from the destination project. The child starts without the parent's branch, worktree or branch pull request. Shared isolation runs in the project's folder. Worktree isolation starts from its default branch, or from each repository of a folder that is not one itself. The [orchestrator](../apps/server/src/orchestration-v2/Orchestrator.ts) records the child as an ordinary subagent of the parent, so permission ceilings, Lineage, questions, Stop and completion wakes follow existing paths. [Thread memory](F37-thread-memory.md) excludes subagents, so an agent's `MEMORY.md` stays with the agent.

### F40.D2 Refused destinations

A missing or archived project is refused. So is the project that holds agents, because its root contains every agent's own folder. A retry of an accepted task returns that task even when the project has since gone.

## Evidence

- [Delegation scenarios](../apps/server/stories/DelegatedTasks.story.ts) send work from an agent's folder, answer the child's question and wake the agent with the result.
- [MCP service tests](../apps/server/src/mcp/OrchestratorMcpService.test.ts) cover the starting folder and branch for each isolation, refused destinations and replay.
