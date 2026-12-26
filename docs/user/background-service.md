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

The current source validates the installer and service files. Installed Linux
acceptance remains pending, so do not treat source checks as proof that a
particular machine completed installation successfully.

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

When the host is in trouble, the sidebar (or a pill at the bottom of the thread
list on mobile) says so: **Low on memory** (this can happen before
memory runs out), **Almost out of disk space** (where T3 Code keeps its data and
worktrees), **Machine overloaded** (work waiting for a CPU), or **Disk I/O waits**
(some tasks are waiting for disk reads or writes).
A machine that is merely busy shows nothing. With several machines in trouble,
one notice covers them all. On Linux the warning names the agents using the most
memory or CPU, and you can force stop one there to free the machine for the
rest. Their threads also show a warning icon in the thread list.

You can hide the notice until the problem clears, for an hour, or until tomorrow
(on mobile, swipe the pill away to hide it until the problem clears). Hiding
lasts only on that device, and a different problem always shows. A notice hidden
until the problem clears also shows again if the problem comes back later, or if
no device was connected to that machine for a while. The thread warning icons
stay. A machine running an older T3
Code can't tell when a problem clears, so there only the timed choices are
offered and a swipe hides the pill for an hour.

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

T3 Code automatically prunes old internal history while keeping conversations. To keep large databases small, turn on **Settings → Labs → Delete old tool calls** on each machine. Once its database passes 1 GiB, T3 Code then permanently deletes tool calls, their output and reasoning that nobody has needed for a while:

- **Subagents:** after 2 days without activity. The parent thread keeps the prompt and the answer.
- **Other threads:** after 30 days without activity.
- **Compacted threads:** 2 days after a compaction, long tool input and output from before it goes. The calls stay with the start and end of a long input, and commands keep the last 2,000 characters of their output.

Messages, answers, plans, failed steps, checkpoints, rendered pages, side chats and anything a live fork still shows stay. Turning it off stops the deletion but does not bring anything back. The provider's own session files are separate and are not changed.

With or without it, very long tool input and output is shortened when it is saved.

T3 Code returns freed space to the disk in the background while you keep working. With 1 GiB or more to return, that takes minutes to a few hours. Databases from older versions never shrink on their own until a one-time offline repair returns the space and turns on automatic shrinking. **Settings → Maintenance** suggests the repair when at least 1 GiB can be reclaimed.

When the desktop app or the background service runs T3 Code on that machine,
select **Reclaim** in Settings on web or desktop. T3 Code checks for free disk
space, then stops, repairs the database, and starts again. It is offline while
the repair runs, and running agents stop. If the repair fails, Settings shows
why.

In other cases, such as a server you started by hand, run `t3 doctor` on the
machine that hosts the environment. It reports the database size and the
space it can reclaim, then asks which repairs to run;
pass `--fix` to run the recommended ones without a prompt (for scripts), or
`--dry-run` to only report. Stop the host process that uses the same data
directory first, whether that is the desktop app, its systemd user service, or
a server you started by hand: the repair refuses to touch a database that is in
use, and names the server process that holds it when it can tell. While the
repair runs, a server started for the same data directory, for example by a
desktop app connecting over SSH, is refused until the repair ends. Use
`--base-dir` for a different data directory.

The repair's time grows with the size of the whole database, not only the
space it reclaims, and can exceed an hour on a large database or a slow disk;
`t3 doctor` shows each step as it runs. It rebuilds the database through a
temporary copy, so it needs free space of about twice the data still in use
(the database size minus the reclaimable space): once in the system temporary
directory (on Linux and macOS, `TMPDIR`, or `/var/tmp` when it is not set) and
once next to the database for its write-ahead log.

If you upgraded from a version before 0.1.0, its database (`state.sqlite`) is
still kept next to the current one so you can roll back. `t3 doctor` reports its
size and never deletes it.
