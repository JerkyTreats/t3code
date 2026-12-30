# Updating T3 Code

On web or desktop hover over **Update** in the sidebar to preview affected apps, servers and providers. Check active threads before confirming. Choose **Later** to postpone desktop restart.

Use **Settings → Environments** for a single server or **Settings → Providers → Update** for one agent. Running chats keep their CLI until the session ends. On mobile use **Update all** in either section and the app store for the app itself.

To preserve a rollback option, back up the host’s entire `userdata` directory while the server is stopped, including the database and any WAL files. Keep the backup with the matching runtime.

## Update a desktop installation

The desktop app updates its bundled server from the [fork release history](https://github.com/JerkyTreats/t3code/releases). Compare the revision suffix in Code, Thread and server versions to identify builds from the same commit. After a remote update, reconnect and verify that the host reports the target version.

For a managed Linux installation, follow the [desktop installation procedure](./install.md#desktop-app) with the AppImage and its matching release descriptor.

## Switch between Stable and Nightly

Use **Settings → About → Update track** on the desktop app. Check the target build’s database compatibility before switching to an older release.

## Continue threads after restarts

**Settings → Maintenance → Continue threads after restarts** is enabled by default. After an update, crash, or reboot (once T3 Code starts again), supported active threads automatically resume—and threads waiting on subagents or monitors are woken and notified that background work stopped.

- Threads waiting for your approval/answer/secret—or archived, snoozed, or settled—are not auto-resumed.
- After 3 consecutive crash recoveries of an unfinished turn, the thread waits for your next message.

## Update an installed command-line runtime

Standalone servers and server images require an operator update.

Replace the executable or image through the same exact-origin installation method. For an authorized source checkout, rebuild from the target revision. Restart with the same home and network options. Verify the version after reconnecting.

## Troubleshooting

- For a protocol mismatch, update the side named in the notice and reload the client. Only one server can own a T3 home.
- If a managed browser or Electron device lacks a newly required permission, [enroll it again](./remote-access.md#manage-pairing-and-device-access) with a fresh portal link. Existing grants retain their issued permissions.
- For incompatible migrations, use the last build that wrote the database or a compatible update. To roll back across a migration, stop the server, preserve subsequent writes and restore the older build with its matching pre-upgrade backup. Reconcile access grants, revoked credentials and shared files before reopening access.

## Recover V1 threads

Stop V1 before starting V2 on the same data directory. The first launch copies `state.sqlite` to `statev2.sqlite`, including access grants, messages and supported attachments. Later pairings, revocations and conversations stay in the database that recorded them. Both versions share settings, workspace files and attachments.

The next message starts a fresh provider session with [selected history](./composer.md#switch-providers). Repeat key constraints. Checkpoints, tool activity, approval records and proposed plans remain in the legacy database. [Database repair](./background-service.md#reclaim-database-space) preserves that file.

If a migrated transcript is missing, inspect your backup read-only without pointing a server at it:

```sh
sqlite3 -readonly /path/to/recovery-copy/state.sqlite
```

```sql
-- List legacy threads
.headers on
.mode tabs
SELECT thread_id, title, updated_at
FROM projection_threads
ORDER BY updated_at DESC;

-- Print one transcript
SELECT role, text, created_at
FROM projection_thread_messages
WHERE thread_id = '<thread-id>'
  AND role IN ('user', 'assistant')
ORDER BY created_at, message_id;
```
