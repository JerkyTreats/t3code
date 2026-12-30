# Persistent agents

Save a thread as a named agent when you want to return to the same model, instructions and project notes. For example, give a reviewer the instruction “Check every database change for a rollback path” and save the project's migration conventions in **Memory**.

## Save and open an agent

1. Open **Agents** beside Projects on web or desktop. On mobile, open **Settings → Agents** and choose a project.
2. Select the machine and project that own the conversation. Choose a thread you started there as the **Home thread**. For a blank home, start a regular project thread first.
3. Enter a unique name for the project, add instructions and memory, then save. Open the agent by name to return to its home.

The home thread controls the model and [permissions](./permission-modes.md). Change the model there to use it on future turns and new delegations. [Schedules](./project-settings.md#scheduled-tasks-and-webhooks) stay with that thread. Each machine keeps its own agents.

## Edit memory and start fresh

Edit the profile yourself. The agent can suggest notes in chat. Save only what you want included in later requests. The name, instructions, memory and formatting must fit within 4,000 UTF-8 bytes. Keep secrets out of these fields.

Changes apply on the next regular message. Messages that start with a slash skip the profile so it stays out of command arguments. This includes skills the provider converts to a leading slash command. Put a few words before an absolute path to include the profile. Sending a message during an active turn keeps that turn's original context. **Clear memory** followed by **Save** removes saved notes from future requests. Providers may still have earlier copies. Use `/clear` in the home thread to start a fresh conversation with the saved profile.

If another device saved first, copy any edits you want to keep before reloading the profile.

## Delegate by name

Enable delegation to let agents in the same project on this machine discover the name and receive the saved instructions and memory. Ask an agent to delegate a task to the saved name. Each [delegation](./subagents.md) creates its own child thread under the parent's permissions. The child can quote the notes in its reply.

Turning delegation off stops new delegations and future profile delivery to existing children while disabled. Deleting an agent detaches its home and children. Their histories remain available.

## Recover an unavailable home

You can clear memory or disable delegation while the home is unavailable. Unarchive the thread or edit the agent to choose another home in the original project. Moving a home to another project stops delivery there. Moving it back restores the association unless you relinked or deleted the agent. Old provider history may travel with a conversation you move or fork. Deleting a project removes its saved profiles.
