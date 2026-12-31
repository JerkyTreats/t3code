# F38 Agent speaking

An [agent](../docs/user/agents.md) that runs on a schedule or webhook reaches the user only when it sends a message or asks a question. Its row carries what it last told or asked them.

## Protected decisions

### F38.D1 Which runs stay quiet

[agentRunStart](../apps/server/src/orchestration-v2/agentRunStart.ts) decides as each turn starts and stores the result in the run's optional `agentRun`. A run belongs to an agent when it works in a direct child of the scratch root, `isListedThreadLineage` holds, and its project is not that folder. **Turn into project** therefore restores ordinary behavior.

`agentRun.repliesBySending` is set when the prompt has a `scheduledTaskId`, is not a slash command, and the provider session can call T3's tools. The same runs receive a note stating the rule. ACP Registry sessions are excluded, because some accept T3's MCP server and never offer its tools. A run that was not told the rule is never silenced.

A user who steers such a run, or answers a question that holds it, turns its text back into a conversation.

### F38.D2 What stays quiet

[agentRuns](../apps/server/src/orchestration-v2/agentRuns.ts) owns the rules and their SQL forms. `isQuietRunForShell` and `quietShellRunTools` ignore a quiet run's text and rendered pages. Upstream's `latestRunQuiet` then keeps unread state, notifications, settlement and the push relay still. `latestAssistantResponseAt` and `latestPublishedResponseAt` skip the same text, so the row keeps its place. A failed run still shows. The timeline keeps everything.

[scheduledReport](../apps/server/src/orchestration-v2/scheduledReport.ts) quotes only sent messages and questions from these runs to the conversation.

### F38.D3 Asking

`send_to_user` takes an optional question with up to six choices, on every thread. The internal `sent_message.record` command stores it as a pending request in upstream's message mode, so the turn ends without waiting. The row reads Input until the user answers or dismisses it. Upstream routes the answer to the session that asked, also after later runs.

### F38.D4 Preview

The thread shell has `agentMessage`, one plain line of at most 160 characters with its time. `unprompted` marks one sent from a quiet run. It is the newest of the last sent message and the last text of an ended run that speaks normally. Each new run first copies the previous run's text to the thread. An agent's open question is `pendingRuntimeRequest.question`. Threads in a project carry neither.

[agentPreview](../packages/client-runtime/src/state/fork/agentPreview.ts) gives clients one value. A message disappears once the user opens the agent and returns with Mark unread. An open question stays.

Notifications show the agent's name and these words. The words can quote private sources such as email, so they stay out of `AgentAwarenessState`. The push relay and phone alerts receive only upstream's name and status.

### F38.D5 Read cost

The thread's stored message supplies the row's reply time during quiet runs, so shell reads never walk their text. An agent that has told the user nothing stores that time with empty text, which the shell omits. Other threads add one lookup by run ID per reply time. No migration or index belongs to this feature.

## Evidence

- [Agent scenarios](../apps/server/stories/AgentSpeaking.story.ts) check quiet runs, sent messages, questions and the runs that stay ordinary, on the stored row and the row built from the thread.
- [Preview tests](../packages/client-runtime/src/state/fork/agentPreview.test.ts) cover visits, Mark unread and open questions.
- [Awareness tests](../packages/shared/src/agentAwareness.test.ts) cover the notification text and keep it out of the relay state.
- [Web notification tests](../apps/web/src/components/ThreadNotificationCoordinator.badge.browser.test.ts) cover browser and desktop notifications.
