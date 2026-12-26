# Updating T3 Code

The app you use and the server running your agents can be on different machines.
When a server is behind your web or desktop app, the update button at the bottom
of the sidebar and **Settings → Environments** name the machine to update.
Official server, Code, and Thread versions include the source revision after
the base version, such as `0.0.42-abcdef0123`. Matching suffixes mean those
artifacts were built from the same source commit.

## Update everything at once

The update button at the bottom of the sidebar updates every connected machine
in one step. It updates outdated providers, then servers hosted by a desktop
app, then the desktop app you are using. A remote desktop app installs the
latest exact-origin release, and its server updates with it. Hover the button
to see what it will update.

On a machine that is always on (up about 22 hours a day for two of the last
three days), the desktop app downloads updates for its current track in advance
when automatic updates are enabled. On other machines, such as laptops and new
installs, updates download when you choose to update. The desktop app also waits
for you when Windows or NetworkManager marks the connection as metered.

While it runs, the button widens to show progress. It names a machine that is
taking longer than usual, and offers **Retry** for a server that failed. Click
it to see every machine. The desktop app restarts once each server has started
its own restart, after a short countdown. Choose **Later** to keep working and
restart from the update button when you are ready. A server still restarting
finishes on its own, and the button keeps showing it after the desktop app
restarts.

Each server checks that it can install the release before it restarts. If the
release is not available to a server yet, its update fails, the server keeps
running, and you can retry. The confirmation lists each machine it skips and why, such as a machine that is
offline or needs a manual update. Command-line and server image installations
always need a manual update; see
[Update an installed command-line runtime](#update-an-installed-command-line-runtime).
Use **Settings → Environments** for the other skipped machines.

If a desktop app restarts on its old version, T3 Code tells you the update did
not apply. It does not install that version again on its own, even when another
device asks. Use the update button on that machine to retry.

The confirmation counts the running threads that the restarts will interrupt,
and how many can resume afterwards. See **Continue threads after restarts**
below.

## Switch between Stable and Nightly

In the desktop app, change **Settings → About → Update track**. The desktop app
checks the selected track and installs its builds. The track applies to this app
only; connected machines keep their own tracks. Your threads, settings, and data
stay.

## Before you update

Restarting a server can interrupt active agents and terminal commands. Saved
threads, settings, and project files remain.

**Settings → Maintenance → Continue threads after restarts** is on by default.
It resumes supported active threads after an update, crash, or machine
restart. Changes are saved to connected environments that support this setting;
update older servers first. If a supported environment was offline or has a
different value, use **Apply to all** in Settings after it connects.
T3 Code must start again on that machine;
the setting does not enable automatic startup. Terminal commands may still be
interrupted, and threads without saved provider resume state need a new message.
A thread that finished its turn to wait on a subagent, a background task, a Claude
monitor, or a command or other monitor the agent said it was waiting on is woken and told that this work
stopped. Other background shells and monitors, such as a dev server and its
watchdog, do not wake it; the thread learns about them with your next message.
A thread is not resumed while it waits for your approval, answer, or secret, or
while it is archived, snoozed, or settled. After three consecutive crash recoveries
of an unfinished turn, the thread waits for your next message, even when crashes
are more than five minutes apart. A completed turn or a planned shutdown resets
that limit.

Updates from the previous orchestration system preserve conversation transcripts but cannot carry
every kind of runtime history forward. Read [Threads from older T3 Code versions](./thread-migration.md)
before continuing an important older thread. Stop the old server before the first launch of the
new runtime on the same data directory. Keep one writable server active, and review access grants
and revocations before a downgrade because authentication is copied only at the first cutover.

## Reconnect after permission changes

After an update that splits permissions, an older connection can lack access to new actions. Re-enroll the affected browser or Electron client using a fresh one-time pairing credential from the external Admin portal. Existing credentials are not silently granted broader access. The portal remains the place to manage enrolled devices.

## When versions don't match

A client and server must speak the same orchestration protocol. If they do not, the connection is
refused rather than running half-upgraded:

- An app newer than the server is blocked before connecting, with a notice telling you to update
  T3 Code on the machine named in the notice.
- A server newer than your app refuses the connection with an update message.

Update the side the notice names, then reconnect.

## Update a desktop installation

The desktop update button downloads metadata and artifacts from the
[exact-origin release history](https://github.com/JerkyTreats/t3code/releases).
Select the update button once to download. After the download completes, select
it again to restart and install.

A desktop-hosted server uses the runtime packaged with that desktop app. Update
the desktop app on the host when a connected client reports that server as out
of date. A supported desktop-managed action can close and relaunch the app on
the host after confirmation.

## Update an installed command-line runtime

The standalone `t3` runtime does not update itself. Replace it using the same
exact-origin artifact or authorized source procedure used to install it, then
restart `t3 serve` with the same host, home, and network options.

For the managed Linux desktop installation, download the new AppImage and its
matching descriptor from the same exact-origin build, then run the installer
procedure in [Install T3 Code](./install.md#desktop-app).

For a source checkout, update it through your authorized exact-origin source
control process, rebuild the runtime, and restart it. Do not substitute a public
package registry command for the installed runtime.

## If an update fails

1. Keep the current runtime stopped while checking the replacement artifact.
2. Confirm that the artifact and descriptor came from the exact-origin release.
3. Confirm that you updated the server host rather than only the client device.
4. Restore the previously installed artifact through the same operator-managed
   installation process if the replacement cannot start.

The application does not provide an npm service rollback command.

Only one server can use a T3 home directory at a time. If startup reports that
another server owns it, stop that server before retrying, or use a separate home
directory and pair with the running server.

### macOS app does not reopen after an Alpha update

Updating an older **T3 Code (Alpha)** installation can replace it with
**T3 Code (Beta)** without reopening the app. Open **T3 Code (Beta)** from
Applications, or run:

```sh
open "/Applications/T3 Code (Beta).app"
```

If an old Dock shortcut no longer opens the app, remove it and add the Beta app
from Applications again.

## If the desktop app does not start

If the desktop app's server keeps failing at startup, T3 Code shows a "T3 Code
could not start" window instead of the app. If a newer version is available,
choose **Update** to install it. If not, the window links to the last version
that started on your computer. Download and install it to go back. Use **Copy
details** to include the error in a bug report.

## Registries and proxies

Each server checks providers installed with npm through its own npm, so the
checks use npm's configured registry, authentication, and proxy settings.
Providers installed with Homebrew or pnpm check through those tools. Configure
npm on the server's machine. If that registry cannot be reached, the provider
update check shows as unavailable. T3 Code itself is never updated from a public
package registry.

## Update providers

**Settings → Providers** shows provider updates for the selected environment.
**Update all** updates every outdated provider on every connected environment
at once. Hover it to see which providers it will update. A provider is left out
when any of its enabled, outdated instances offers only a manual update command,
or when its instances use different update commands, such as two instances that
run different CLI installs. Update those by hand, or point every instance of the
provider at the same CLI.

After a successful provider CLI update, T3 Code refreshes model discovery for
every enabled instance of that provider using its own configuration. Connected
clients receive the refreshed catalogs automatically. Provider update checks
must be enabled to download the latest T3 Code model catalog.

Provider updates do not restart running chats. An existing session can keep
using the previous CLI until it ends. If discovery fails, check the provider
status and refresh it again.

Turn on **Automatically update provider CLIs** (**Automatic updates** on mobile) in **Settings → Providers → Advanced** to install compatible updates per environment when no agent is working or waiting for your approval. A new release is installed once it has been out for a day, and a failed update is retried once a day later (requires provider update checks).

## Mobile updates

To update an environment from your phone, open **Settings → Environments** and
select it. **Check for updates** finds the latest release on that environment's
current release channel. Keep the app open while the environment updates and
reconnects. Hosts that cannot update remotely show instructions for updating on
the machine instead. In **Settings → Providers**, a provider's page can also
install a recommended version or copy its update command, and **Update all**
updates every outdated provider on the selected environments that T3 Code can
update itself.

The same page lets you refresh provider status and update supported providers.
These controls require a connected environment and permission to operate it.
Provider update checks and restart continuation preferences are in
**Settings → Maintenance**. If provider update checks are disabled, enable them
there before refreshing to find newer versions. The same setting controls whether
T3 Code downloads model catalog updates, so with it off new models may not appear
until you enable it and refresh provider status.

Install App Store or Google Play releases as usual. The mobile app can also
download updates in the background and apply them when you next leave the app.
It saves drafts and queued messages before restarting. If you keep the app open
for a long time, it may ask to install immediately. Choosing **Later** leaves
the update queued for the next suitable moment. When a newer store release has
been out for about half a day and your device has not installed it, the thread
list shows **Update available**; dismissing it hides that release while
**Settings → About** keeps the link.
