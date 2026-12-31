# Agents

An agent is a thread with its own folder in place of a project. [Start one](./thread-sidebar.md#start-an-agent) and tell it what you want. There is no form or profile. It sits in the same list as your project threads. Pin, rename, snooze or archive it like any other thread, and change its model or [permissions](./permission-modes.md) in the composer.

Each agent has its own face in the thread list, the same on every device. The face moves once when the agent finishes, asks you something, gets stuck or hears from you, and its expression stays until you deal with it. It holds still when your system asks for reduced motion.

## What it remembers

When an agent's folder holds a `MEMORY.md`, T3 Code sends the file with each message you, a [schedule](./project-settings.md#scheduled-tasks-and-webhooks) or another agent sends to it. It reaches every provider and survives a restart, `/clear` and a change of model.

- Ask the agent to remember something, or edit the file yourself. An edit applies from the next message.
- Write it any way you like. T3 Code never rewrites, summarizes or sorts it.
- Up to 4,000 bytes are sent, including formatting. The agent is told when a longer file was cut and can read the rest.
- The rest of the folder is the agent's to use for scripts, notes or a larger memory of its own.
- Choose [Git actions](./source-control.md#show-git-actions) → **Initialize Git** to review or undo changes to the file.

Keep secrets out of `MEMORY.md`. An agent that reads email or web pages can save text from them there, so review the file when it handles outside content.

Messages that start with a slash skip the file so it stays out of command arguments. A message sent during a running turn uses the copy that turn started with. Deleting the file stops delivery, and earlier copies stay in the conversation until `/clear`.

## How it reaches you

An agent often runs without you, on a [schedule or webhook](./project-settings.md#scheduled-tasks-and-webhooks). In those runs it speaks up only by sending you a message or asking a question. Its other text stays in the thread and does not move, mark or announce it.

- **A message** moves the agent up the list, marks it unread and notifies you with the agent's own words.
- **A question** shows **Input** until you answer or dismiss it, even while later runs come and go. Pick one of its choices or type your own answer. The answer goes to the run that asked.
- A failed run still shows as failed.

Runs you start work as in any thread, and so does a scheduled run you write into. A scheduled prompt that starts with a slash, or a provider that cannot use T3 Code's tools, shows everything the agent writes.

Notifications on a computer show the agent's words. Phone notifications show only its name and status, because they pass through outside push services.

## Send work to a project

Ask an agent to do something in a project and it can start a [subagent](./subagents.md) there. The subagent works in that project's folder and gets only its task. It stays with the agent that started it: open it from the agent, answer its questions there, and the agent hears the result.

## Where it applies

Threads in a project do not send `MEMORY.md`, because that folder belongs to the project. The exception is a project made with **Turn into project**. It keeps the same folder, so every thread that works directly in it receives the file. [Subagents](./subagents.md) and side chats do not receive their parent's file. Moving the thread to another project leaves the folder behind and stops delivery.
