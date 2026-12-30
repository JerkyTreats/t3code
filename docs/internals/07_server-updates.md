# Server updates

## Update owners

The packaged desktop app owns its application update through the Electron updater. A standalone or
headless server is part of an operator-managed deployment and does not replace itself. The server
reports this boundary through the
[official runtime update policy](../../apps/server/src/fork/officialRuntimeUpdatePolicy.ts). There
is no server launcher protocol or server-side installation service.

## Desktop prepare and commit

The [desktop update bridge](../../apps/server/src/desktopUpdate/DesktopAppUpdate.ts) asks the
desktop process to check for and download an update. Preparation returns a request token and target
version while the current server connection is still alive; receiving it does not install the
update.

The client commits the token only after it has received the preparation result. The
[desktop update owner](../../apps/desktop/src/updates/DesktopRemoteUpdates.ts) accepts the commit
only while the same downloaded version remains prepared. The reservation expires after five minutes,
and cancellation clears an uncommitted reservation.

An accepted commit stops every bundled backend before the desktop updater installs and relaunches
the app. The old server does not report success; a reconnect on the prepared target version is the
success proof. If the install request fails before relaunch, the desktop app restarts the stopped
backends and reports the failure for the same request token.

## Startup readiness

The replacement bundled server initializes persistence and migrations as runtime dependencies,
starts the HTTP listener, parks long-running roots at their activation boundary, then opens command
handling and publishes its ready event. A listening socket alone does not prove command readiness.
[Server runtime startup](../../apps/server/src/serverRuntimeStartup.ts) and
[server activation](../../apps/server/src/serverActivation.ts) own this sequence. It is independent
of the desktop preparation token. Follow the [persistence contract](../../fork/persistence-compatibility.md)
for database compatibility and [rollback steps](../user/updating.md#troubleshooting) before restarting an older build.

## Recovering interrupted threads

- On startup, retire effects tied to the lost process before admitting new work.
- Persist restart-continuation intent in the durable outbox and wait for activation before running
  it so slow providers never delay readiness.
- Cap consecutive crash recoveries per unfinished turn so a crashing turn cannot loop forever.
- Never auto-continue a turn that is archived, settled, snoozed, user-stopped, or waiting on a
  blocking user action (approval, question, or secret).
