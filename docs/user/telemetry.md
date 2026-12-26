# Product usage data

Choose **Off**, **Minimal** (the default), or **Full** for telemetry. Usage events do not include prompts, responses or file contents.

Change the level in **Settings → General → Privacy & telemetry** in the web and desktop apps. Settings lists a computer only when its level differs from this device. The mobile app has no level: the computer a phone is connected to sends the usage events, at that computer's level.

## Levels

- **Minimal** sends [individual usage events](#what-minimal-sends) with hashed IDs.
- **Full** adds [custom model names and more diagnostics](#what-full-adds), such as crash and performance reports. A custom model name [can reveal a private deployment](#what-full-can-reveal). Full takes effect as soon as you select it.
- [**Off**](#turning-telemetry-off) stops usage events, automatic error reports, and connection diagnostics. T3 Code sends no event when you turn telemetry off. The mobile app's own reports have separate switches.

### What Minimal sends

- **App and host:** app version, release channel, operating system, CPU architecture, WSL distribution family (such as Ubuntu or "other"), server mode, and client type.
- **Clients:** surface (web, desktop, mobile, or CLI), browser name, device type and model, how the client connects, and the number of threads and projects.
- **Turns:** provider, catalog model name, reasoning effort, service tier, permission and interaction mode, how the turn started (for example scheduled or by a subagent), outcome, duration, and token counts.
- **Tools and features:** names of T3 tools that agents call, their outcome and error code, delegated task results, some feature names, and the outcome of ChatGPT sign-in and account transfer.
- **Links:** hashed IDs that link an install to its devices. See [Identifiers](#identifiers).

Each event has its own ID and timestamp. Minimal omits custom model names. No level sends repository names. A model name is sent when T3 Code's bundled catalog has it, or when the provider's own list has it and you sign in to the vendor directly: a personal Google account or Gemini API key for Antigravity, a ChatGPT or OpenAI API key account for Codex, a Claude subscription or Anthropic API key for Claude. A direct sign-in can list early-access models, and their names are then sent. Any other model appears as `custom:<driver>`, for example `custom:codex`. This covers a custom endpoint or gateway, a cloud deployment such as Bedrock, Gemini Enterprise or Agent Platform, and a sign-in that T3 Code cannot identify. Grok Build, Kiro and Muse Code have no bundled catalog, so they use the provider's own list in the same way. Mobile crash reporting is separate from the error reports that Full adds.

### What Full adds

- Custom model names, after filtering.
- Provider sign-in type (such as a Claude plan, an API key or a custom endpoint), the number of provider instances, and the provider drivers you enabled.
- Names of settings you changed from their default, never their values. This includes the Labs features you turned on.
- How many tool calls of each kind a turn made: commands, file changes, file searches, web searches, subagents, and other tools. Never a command or a file path.
- How many times a turn used each tool from a fixed list: the built-in tools of a provider, such as Read and Grep, and T3 Code's own tools. Every other tool is counted together as "other". Full never sends the name of an MCP server or of a custom tool.
- The version of the provider CLI, when it is a plain version number.
- Time to first output, how long the database took to open at startup, and event-loop stall signals with memory use.
- A summary of slow operations, at most once every 6 hours: how many app requests and Git operations ran, their typical and slowest times, the 10 slowest of each by name, and the size of the database file. Live updates that stay open are not counted. The names are the names of the operations in T3 Code's code. The summary has no arguments, paths, branch names or SQL.
- A count each time a provider process stops by itself during a turn, with the provider name.
- A count when the desktop window's process dies or the server did not stop cleanly, with a reason from a fixed list. T3 Code sends at most one of these an hour for each.
- Automatic error reports: the error class or failure code, up to 8 T3 Code source file names with line numbers, a fingerprint, and a repeat count. Reports about a provider run add the provider and model. Reports never include the error message or the full stack.

## Identifiers

Usage events use pseudonymous IDs.

- **Install ID.** When telemetry is enabled, each server or desktop install creates a random ID in the `anonymous-id` file in its state directory (`~/.t3/userdata/anonymous-id` by default). Events carry a SHA-256 hash of it. Anyone with the raw ID and the stored events can match them.
- **Device IDs.** As a client connects, it can give the host a hash of a random device ID. The web and desktop apps do this only when their telemetry is on. The mobile app always does, and the host sends it on only at Minimal or Full. The host sends these hashes to ingest only in a link event. Ingest replaces each with a keyed hash before storing or forwarding the event.

These IDs link usage events from one install over time. T3 Code does not use your Claude, OpenAI, or other provider account to identify you.

## What Full can reveal

A custom model name can reveal a private deployment, an internal proxy, or a company name. T3 Code filters out URLs, spaces, unusual characters and common token and email patterns. When it recognizes a local model path, it keeps only the file name. Filtering cannot catch every sensitive value. Treat the name as sent.

If this is sensitive, keep Minimal or choose Off.

## How your choice applies

Your choice is saved on this device. T3 Code also writes it to each connected host that you can change and that is not locked. Settings lists a host when its level differs from this device.

- **Lowering** applies at once to those hosts. Later, a device with the lower choice also lowers a host when it connects, unless the host has a newer choice. This uses the time of each choice, so device clocks can change the result. A tie goes to the more private level.
- **Choosing Full** applies immediately to this device and to your connected computers that are below Full. If one of them is Off, T3 Code asks first, and only the computers you select change. A host that connects later keeps its level. To include it, apply Full again.
- **Raising to Minimal** asks first, and applies only to the hosts you select. Hosts you did not select keep their level. Lowering this device never raises a host that is lower, unless you select it.
- **Not changed:** read-only connections, offline hosts, hosts locked by an [environment variable or managed policy](#environment-variables-and-managed-policies), and hosts too old for the three levels. When T3 Code asks you to confirm a change, it lists each with the reason. Change a read-only host on the host itself. Old hosts ignore the saved choice, so turn them off with an environment variable. A host that keeps its level also keeps what this device told it when it connected (its hashed ID, app version and operating system, and at Full the names of its Labs toggles) until this device connects again.
- **Paused hosts:** a desktop app sends nothing until your login shell answers (see [below](#environment-variables-and-managed-policies)). Settings shows it as paused with its saved choice. Full does not raise it, and a raise to Minimal does not select it by default.
- **Failed saves:** a host that does not accept the change is listed as not changed. If this device cannot save a lower level, it uses the lower level until you reload or restart the app, and you can apply the level again to retry. If it cannot save a higher level, no host is raised.
- **Unreadable settings:** if a saved choice exists but cannot be read when T3 Code starts, T3 Code uses Off until it can. A server that is running keeps the last level it read.

## Turning telemetry off

T3 Code saves Off on this device and sends the setting to [connected computers you can change](#how-your-choice-applies). Each device or host that applies Off stops sending telemetry, drops queued events and cancels retries. Turning telemetry back on does not send the discarded events.

Requests already in progress can finish. Off does not:

- delete data already sent,
- stop your own [OpenTelemetry export](#export-diagnostics-to-your-own-receiver) or local logs,
- stop traffic that features need, such as provider requests and desktop update checks.

## Environment variables and managed policies

These take precedence over the saved setting and lock it. In the desktop app and in a browser opened from that server, Settings then shows the locked level, cannot change it, and names what locks it. That device also sends nothing above the locked level to other computers it connects to. The lock stays on that computer: it is not saved as your choice and does not change other computers.

- **Server / CLI:** set `T3CODE_TELEMETRY_TIER=off|minimal|full`, `T3CODE_TELEMETRY_ENABLED=false`, or `DO_NOT_TRACK=1` before starting. Precedence: managed policy, then `DO_NOT_TRACK`, then `T3CODE_TELEMETRY_ENABLED=false`, then `T3CODE_TELEMETRY_TIER`, then `T3CODE_TELEMETRY_ENABLED=true`, then CI detection, then the saved setting. An unknown `T3CODE_TELEMETRY_TIER` value means Off. `T3CODE_TELEMETRY_ENABLED=true` turns a saved Off into Minimal. CI environments (`CI`, `GITHUB_ACTIONS`, `GITLAB_CI`, `JENKINS_URL`, and others) default to Off unless one of the two T3 Code variables is set.
- **Desktop app:** set the variables in your login shell profile (macOS and Linux) or PowerShell profile (Windows), then restart the app. The app sends no telemetry until it reads them from your own login shell: `SHELL`, or your account's login shell when `SHELL` is not set. Another shell can supply `PATH`, but it does not end the wait. If your shell fails or never answers, telemetry stays paused. Check that Settings shows the level as locked. With the WSL backend on Windows, the app passes the variables to WSL once, when it starts the backend, and does not wait for your PowerShell profile. Set them as Windows user environment variables instead.
- **Managed policy:** administrators can set `"telemetry": false` in [managed policy](./managed-policy.md#other-capabilities) for servers and desktop apps.

Builds from before the three levels ignore the saved setting. Use `T3CODE_TELEMETRY_ENABLED=false` for those.

## Agent feedback

Agent feedback is turned off in this build and cannot be turned on. Agents do
not see the feedback tools, `t3 feedback` sends nothing, and no problem report
leaves your machine for the T3 team.

## Relay connection diagnostics

Builds configured with a relay tracing endpoint send relay connection traces to Axiom to diagnose
connectivity. These are
separate from product events. Depending on the client version, traces can include connection
timings, environment identifiers and the connected machine's name. Failed spans can include error
messages and stack traces; error text can quote a value the app was handling.

To disable product events and relay tracing from the server, set
`T3CODE_TELEMETRY_ENABLED=false` in its environment before starting it. Relay tracing also stops
when `T3CODE_OTEL_SDK_DISABLED` or `OTEL_SDK_DISABLED` turns OpenTelemetry export off.

An administrator can turn product events and relay tracing off in the server and desktop app with
a [managed policy](./managed-policy.md#other-capabilities). This does not control traces sent by
separate browser or mobile clients.

The desktop app reads `T3CODE_TELEMETRY_ENABLED` from your shell profile (for example `~/.zshrc`) on macOS and
Linux, so export it there and restart the app. On Windows, set it as a user environment variable.

The web app in a browser, including one the `t3` CLI opens, does not read these environment
variables. When its build has relay tracing configured, it sends its own connection traces even
if the server has opted out. The browser app has no relay tracing toggle.

## Mobile app diagnostics

When the iOS or Android app crashes or hits an error, it sends a report to T3 Code: the error
message, the stack trace, the app version, and the device model and OS version. Each launch also
sends startup timings, and every report carries a random ID for the install. Reports go to Axiom.
They do not include your threads, prompts, or connection details,
but an error message can quote a value the app was handling.

To stop sending them, turn off **Send crash reports** and **Send connection traces** in
**Settings → About T3 Code → Diagnostics**. A computer's telemetry level does not change them.
Server environment variables and managed policy do not disable mobile tracing.

## Export diagnostics to your own receiver

This sends traces, metrics, and logs to a receiver that you run. It is separate from T3 Code
telemetry, and Off does not stop it.

Open **Settings → Maintenance → Diagnostics**, select an environment, and enter each signal's OTLP HTTP
endpoint under **OpenTelemetry export** (for example `http://localhost:4318/v1/traces`). Save, then
restart that environment's server. The receiver must be reachable from the server's machine.
**Test** sends an empty export from the server to check an endpoint before or after you save it;
saved endpoints are checked when the section opens. Checks send authentication headers only to
the signal's currently running endpoint and do not follow redirects. To check a new endpoint
that requires authentication, save it and restart the server first.

`T3CODE_OTLP_*_URL` and standard `OTEL_EXPORTER_OTLP_*` environment variables override the saved
settings. An overridden signal shows **Set by environment** and names the variable that set it, and its
**Test** checks the running endpoint instead of the field. Saved endpoints are sent without headers.
For a receiver that needs auth headers, set its endpoint with `T3CODE_OTLP_*_URL` plus
`T3CODE_OTLP_HEADERS` (and `T3CODE_OTLP_PROTOCOL=http/protobuf` if it does not accept JSON), or with
`OTEL_EXPORTER_OTLP_ENDPOINT` / `OTEL_EXPORTER_OTLP_<SIGNAL>_ENDPOINT` plus the matching
`OTEL_EXPORTER_OTLP_[<SIGNAL>_]HEADERS` and `OTEL_EXPORTER_OTLP_PROTOCOL`.
