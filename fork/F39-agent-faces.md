# F39 Agent faces

An [agent](../docs/user/agents.md) is a thread with its own folder and no project. Each one has a face, so the thread list shows which rows are agents and what each needs. [F37](F37-thread-memory.md) owns the label and the memory.

## Protected decisions

### F39.D1 One face per thread

[agentFaceOf](../packages/client-runtime/src/state/fork/agentFace.ts) picks one of 23 shapes and one of nine colors from a hash of the thread ID. Nothing is stored and every client draws the same face. The colors include no grey, because the row's tint has to show. Threads pick a shape by its position in [agentFaceShapes](../packages/client-runtime/src/state/fork/agentFaceShapes.ts), so adding, removing or reordering a shape gives existing agents new faces.

The shapes and eye positions come from [open-bot-avatar](https://github.com/DominikScholz/open-bot-avatar) under the MIT license, whose notice stays in the file. The fork adds no dependency for them. A face is one flat path with two eyes, which is all that shows at row size.

### F39.D2 Where faces show

The face replaces the project icon on agent rows in the web and desktop sidebar, its search results, the web and desktop thread header, and the mobile thread lists. It is decorative and hidden from assistive technology, because the row already carries its label and status. Drafts, pickers and project threads keep their icons.

### F39.D3 Row states

An agent row has no background at rest. Hover, open and selected keep the strength every row uses and lean 45 percent toward the face's color. [agentFace.css](../apps/web/src/fork/agentFace.css) redefines the sidebar's own row variables on agent rows, so themes, contrast settings, dragging and file drops follow without their own rules. [agentRowTheme](../apps/mobile/src/features/threads/agentRowTheme.ts) does the same with the mobile theme. The focus ring stays the app's own. A settled agent's face is grey and faint.

### F39.D4 One move per change

A face moves once when the agent's own state changes, then holds its expression until the state clears.

| Change                  | Move       | Expression |
| ----------------------- | ---------- | ---------- |
| It speaks up unprompted | Two hops   | Happy      |
| It needs an answer      | Head shake | Waiting    |
| It finishes             | One hop    | Happy      |
| It fails                | Slump      | Stuck      |
| The user writes to it   | Nod        | Unchanged  |

Moves last under 0.7 seconds, use transforms only and never loop. `takeAgentMove` treats the first state after the environment goes live as already seen, so opening the app, reconnecting, reordering the list and marking a thread unread play nothing. Rows outside the viewport and systems that ask for reduced motion show the expression without the move.

A rising agent row paints the open tint over a solid sidebar color, because it would otherwise show the rows it passes. [Sidebar.motion](../apps/web/src/components/Sidebar.motion.ts) marks the row while it rises.

### F39.D5 The message line

`agentPreviewOf` returns what the agent last told or asked the user. With a message, the row's second line shows it in place of **Agent** until the user deals with it, and an unprompted message gets two hops. The words come from [F38 agent speaking](F38-agent-speaking.md), which also says whether the message was unprompted.

## Evidence

- [Face tests](../packages/client-runtime/src/state/fork/agentFace.test.ts) pin known faces and cover the once-only rule.
- [Row tests](../apps/web/src/fork/AgentFace.browser.test.tsx) compare an agent row with a project row in a browser.
