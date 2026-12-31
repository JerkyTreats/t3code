# Persistent agents

A persistent agent is a thread you keep. Start one with [**No project**](./thread-sidebar.md#start-without-a-project) and tell it what you want. There is no form, profile or separate list. Pin, rename, snooze or archive it like any other thread, and change its model or [permissions](./permission-modes.md) in the composer.

## What it remembers

Every No project thread has its own folder. When that folder holds a `MEMORY.md`, T3 Code sends the file with each message you, a [schedule](./project-settings.md#scheduled-tasks-and-webhooks) or another agent sends to the thread. It reaches every provider and survives a restart, `/clear` and a change of model.

- Ask the agent to remember something, or edit the file yourself. An edit applies from the next message.
- Write it any way you like. T3 Code never rewrites, summarizes or sorts it.
- Up to 4,000 bytes are sent, including formatting. The agent is told when a longer file was cut and can read the rest.
- The rest of the folder is the agent's to use for scripts, notes or a larger memory of its own.
- Choose [Git actions](./source-control.md#show-git-actions) → **Initialize Git** to review or undo changes to the file.

Keep secrets out of `MEMORY.md`. An agent that reads email or web pages can save text from them there, so review the file when it handles outside content.

Messages that start with a slash skip the file so it stays out of command arguments. A message sent during a running turn uses the copy that turn started with. Deleting the file stops delivery, and earlier copies stay in the conversation until `/clear`.

## Where it applies

Threads in a project do not send `MEMORY.md`, because that folder belongs to the project. The exception is a project made with **Turn into project**. It keeps the same folder, so every thread that works directly in it receives the file. [Subagents](./subagents.md) and side chats do not receive their parent's file. Moving the thread to another project leaves the folder behind and stops delivery.
