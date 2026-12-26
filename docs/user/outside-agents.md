# Outside agents

Agents that T3 Code did not start can work with an environment through its MCP
server. They can read projects and threads, start and message threads, and
check which providers and models are available. This covers Claude Code or
Codex in your own terminal, ChatGPT, and bots that support MCP. Each agent signs
in once, and you choose what it may do.

## Add T3 Code to an assistant app

Add the environment's [MCP URL](#get-the-mcp-url) as a remote MCP server with
OAuth in that app, then approve the sign-in page it opens. The **Use T3 Code in
another app (MCP)** wizard needs T3 Connect, which this build does not include.
To reach your other machines through the same connection, turn on **Linked
environments** in Labs and [link them](./remote-access.md#link-another-environment).

Apps that require their own client ID cannot connect.

## Get the MCP URL

In **Settings → Environments**, open a saved environment's menu and choose
**Copy MCP URL**. The URL is the environment's address followed by `/mcp`, for
example:

```text
https://<environment-address>/mcp
```

The copied URL uses the route this device is connected over, so an agent on
the same device can reach it.

- **An agent on your own computers** can use `localhost` on the host or any
  `https` address, such as
  [Tailscale HTTPS](./remote-access.md#tailscale-https). Signing in sends the
  agent's credentials to the environment, and agents only do that over `https`
  or to `localhost`. A plain-`http` LAN or Tailscale address, like
  `http://100.x.y.z:3773`, lets an agent find the environment but not finish
  signing in.
- **A hosted agent**, such as ChatGPT or a bot running in the cloud, must reach
  the environment from the internet over `https`. A Tailscale address only
  works from your own tailnet.

## Approve a sign-in

The first time an agent connects, it opens a sign-in page on the environment.
The page names the agent and where its access goes:

- For an agent on your computer, approval returns to a `localhost` address on
  the computer that opened the page.
- For a hosted agent, approval goes to that service, such as `chatgpt.com`.
  Anyone who runs that service gets the access.

Only approve a sign-in you just started. A browser paired with the standard permissions, including one enrolled through the Admin portal, includes access management and can approve without a code. A browser paired with narrower permissions, or paired before access management joined the standard permissions, needs a pairing code from an authorized host operator, issued with `t3 auth pairing create`, or a fresh pairing. The app has no controls for issuing or managing credentials. The external Admin portal remains responsible for enrolled browser and Electron devices, and disabling or deleting a device there ends its access at once.

With a code, choose what the agent may do here: **Auto** is
selected by default, or the closest lower mode allowed by your organization’s
policy. Approving without a code starts at **Read only**:

- **Read only** lets the agent read projects and threads and see
  the available providers and models. It cannot change anything.
- **Supervised** through **Full access** also let it start, message and stop
  threads in every project. A thread it starts or steers cannot run with more
  permissions than the mode you chose.

## What outside agents can call

Some tools only work for an agent running inside a T3 thread, because they act
as that thread: subagents, secret requests, rendered HTML, the browser preview,
devices, and worktree handoff. They still appear in an outside agent's tool
list, but calling one returns an error saying it needs an agent running inside
T3 Code.

- To hand off work, start a thread with `t3_thread_launch`, then follow it with
  `t3_thread_wait` or `t3_thread_read`, instead of `create_threads` or
  `delegate_task`.
- Tools that default to the caller's own project or thread need an explicit
  `projectId` or `threadId`.
- To list threads across projects, call `t3_thread_list` with
  `allProjects: true`, or use `t3_thread_search`.
- **MCP Events (`io.modelcontextprotocol/events`)**: Bots can poll, stream, or
  subscribe via HTTPS webhooks (up to 1-hour leases; latest 1,000 milestones
  buffered in memory) for turn, approval, guest, PR watch, and workflow events.
  For local webhook testing, set
  `T3CODE_MCP_WEBHOOK_ALLOWED_HOSTS=localhost,127.0.0.1` on the server.

## Claude Code

```sh
claude mcp add --transport http t3 https://<environment-address>/mcp
claude mcp login t3
```

`claude mcp login` opens the sign-in page in your browser. On a machine
without a browser, add `--no-browser`, open the printed URL elsewhere, and
paste the final URL back when asked. `claude mcp list` shows `t3` as connected
once you approve.

## Codex

```sh
codex mcp add t3 --url https://<environment-address>/mcp
codex mcp login t3
```

`codex mcp login --no-browser` prints the sign-in URL instead of opening it.
`codex mcp list` shows `t3` with OAuth once you approve.

## ChatGPT

Add the environment as a custom MCP app in ChatGPT's apps settings:

1. Create a new app or plugin with a custom MCP server.
2. Set the server URL to `https://<environment-address>/mcp`, using an address
   the internet can reach.
3. Choose **OAuth** for authentication. ChatGPT discovers the rest; you do not
   need a client ID or secret.
4. Create the app, then approve the sign-in page that opens.

## Other agents and bots

Any agent that supports remote MCP servers over HTTP with OAuth can connect. Give
it the MCP URL and choose OAuth, and the agent finds the sign-in settings itself.
Agents without OAuth support cannot connect.

## Scripts on the host

On the machine that runs the environment, `t3 thread` uses the same tools
without a sign-in:

```sh
id=$(t3 thread start . "Find why the tests are slow")
t3 thread send "$id" "Now fix it" --wait
t3 thread send "$id" "Start over: review the diff" --fresh
t3 thread show "$id"
t3 thread configure "$id" --provider codex --model gpt-5.5
t3 thread settle "$id"
t3 thread list
```

- `.` means the project that contains the current folder, or a git worktree of its repository; a project id also works.
- Pass `--worktree <base-branch>`, `--title` / `--generate-title`, `--provider <id> --model <slug>`, `--option id=value` (e.g. `reasoningEffort=high` for Codex, `effort=high` for Claude), or `-` to read the prompt from stdin.
- Without `--worktree`, a thread starts where the project's new threads do by default. Pass `--local` to start it in the project folder even when that default is a new worktree.
- `--wait` prints the reply and exits `1` on failure/stop or `2` when waiting for user input. Add `--json` for structured output including the thread ID.
- `t3 thread configure` prints a thread's provider and model. With `--provider` and `--model` (and `--option`), it saves them right away, as the `t3_thread_configure` tool does. A running turn keeps its model, and the next turn uses the new one. A running turn blocks a provider change.
- To start a fresh provider session in the same thread, pass `--fresh` to `t3 thread send`. The composer's `/clear` does not work here: `t3 thread send` passes it to the provider as ordinary message text.
- `t3 thread list` shows a thread that asked a question as `needs input`. `t3 thread send` answers that question instead of queuing a new turn. With `--fresh` it exits with an error until the question is answered.
- `t3 thread settle` moves a finished thread out of the active list, as Settle does in the app. A new message brings it back, or run `t3 thread unsettle`.
- `t3 thread show --json` gives each message `createdBy` (`user`, `agent`, or `system`), `creationSource`, and `senderThreadId`. `creationSource` records how the message reached the thread (`web`, `mobile`, `mcp`, `provider`, or `server`). For messages sent from the composer, the web and desktop apps use `web` and the mobile app uses `mobile`. `mcp` covers sends from another thread, an outside agent, or a `t3 thread` command. A person's answer to an agent's question can have `creationSource` set to `server`. A `null` `createdBy` or `creationSource` means that detail is unknown. A `null` `senderThreadId` means no thread on this machine is recorded as the sender. A sender on a linked machine is not shown.

## Remove an agent

Ask the authorized host operator to revoke the agent session through the operator auth controls. The embedded access inventory is not available in this fork. A sign-in lasts 30 days; after that the agent asks you to approve it again.
