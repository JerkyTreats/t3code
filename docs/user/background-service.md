# Keeping a T3 Code host available

A remote client can reach T3 Code only while the host runtime is running and the
machine is awake. Choose the host process that matches your installation.

## Packaged desktop host

Keep the desktop app running on the host. Updating the app also updates its
packaged server runtime.

The managed Linux desktop installer creates the `t3code-desktop.service` systemd
user service as part of one verified artifact installation. Inspect that service
with standard systemd tools:

```sh
systemctl --user status t3code-desktop.service
journalctl --user -u t3code-desktop.service
```

Restart it after an operator-managed configuration change with:

```sh
systemctl --user restart t3code-desktop.service
```

## Command-line host

Run the authorized installed runtime directly:

```sh
t3 serve
```

The `t3` CLI has no built-in service-management commands. If the server must
survive logout or restart, configure your operating system or process supervisor
to run the absolute path to the installed `t3` executable with your normal
`serve` options. Keep that service definition under operator control and update
the executable through the same exact-origin installation method.

Record the service name, runtime path, working directory, `T3CODE_HOME`, bind
address, and log destination in your own runbook. Do not place pairing links,
session credentials, or provider secrets in a published service definition.

## Host warnings

The sidebar or mobile thread list warns about low memory, low disk space, CPU overload or disk waits. On Linux you can inspect the busiest agents and stop one from the warning. Dismissing the warning affects only this device.

## Troubleshooting

For the managed Linux desktop service, inspect systemd status and the journal as
shown above. If the service stops when an SSH session closes, verify that the
user manager and lingering policy on that host are configured by its
administrator.

For an operator-managed command-line service, use that supervisor's status and
log commands. You can also stop the managed process and run the same installed
command in a terminal to inspect startup output:

```sh
t3 serve
```

## Reclaim database space

**Settings → Labs → Delete old tool calls** permanently removes older tool details and reasoning above 1 GiB, including inactive subagent output after two days and ordinary thread output after 30. Compaction can shorten older calls after two days. Messages remain. Turn this off on each host to stop deletion. Lost details stay lost and long outputs can still be truncated.

Space returns gradually. **Settings → Maintenance → Reclaim** forces compaction and **stops running agents**. Older databases need this once before they shrink automatically.

Before running a repair, stop the desktop app or the supervisor and server using that data directory. Use `--base-dir` to select another data directory.

```sh
t3 doctor --dry-run  # Report only
t3 doctor            # Choose repairs
t3 doctor --fix      # Apply recommended repairs
```

Allow free space equal to the active data size in both the temporary directory and the database directory. A large repair can take over an hour. `t3 doctor` reports the size of the [legacy database](./updating.md#recover-v1-threads) and leaves it in place.
