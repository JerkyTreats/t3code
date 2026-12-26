# Install T3 Code

T3 Code runs coding agents on your computer (or server) and lets you control them from the desktop app, web app, or mobile app. Install T3 Code on the machine where your agents will run first.

## Requirements

Command-line use, SSH hosts, and WSL backends need Node.js 22.16 or later in the
22 series, 23.11 or later in the 23 series, or 24.10 and later. The native
desktop app includes its server runtime.

Building from the current source checkout uses the stricter root toolchain and
requires Node.js 24.13.1 in the 24 series. Follow the version declared in the
root `package.json` when that requirement changes.

You need an installed, authenticated provider before starting a thread. You can
launch T3 Code and configure providers afterwards.

## Fork desktop and server distributions

Install this fork's desktop and command-line server runtimes only from the
[exact-origin release history](https://github.com/JerkyTreats/t3code/releases),
an artifact supplied through that repository, or an authorized checkout of the
same source. This fork does not install or run T3 Code from the public npm
registry. Package-manager entries for another repository are not supported
desktop or server distributions of this fork.

An installed command-line runtime uses the `t3` executable directly:

```bash
t3
t3 --help
```

Use `t3 serve` when the host should run without opening a browser. Keep the
installation method recorded so you can replace the runtime from the same
exact-origin source when updating.

## Desktop app

Download desktop artifacts only from the exact-origin release history. The app
checks desktop update metadata against that same repository.

The managed Linux installer requires an AppImage and its adjacent
`.AppImage.release.json` descriptor from the same exact-origin build. Run the
installer from an authorized exact-origin checkout and provide the HTTPS origin
the installed desktop client should open:

```bash
node scripts/install-linux-desktop.mjs \
  --artifact /path/to/T3-Code.AppImage \
  --descriptor /path/to/T3-Code.AppImage.release.json \
  --production-server-url https://server.example.test
```

The installer verifies the descriptor and artifact before changing its managed
destination. It installs the launcher, desktop entry, URL handler, and Linux
user service together. Source checks and installed acceptance are recorded against the exact build being installed. Prior artifact evidence does not establish acceptance of a later build.

### The `t3` command

The desktop app bundles `t3` and sets it up on first launch (manage anytime under **Settings → About → t3 command**). Use **Add to PATH** if needed, then open a new terminal.

### Windows Subsystem for Linux

Choose a WSL distro in **Settings → Sharing & access** to run agents and projects
there. Install Node.js and provider CLIs inside that distro. T3 Code uses the
matching server runtime packaged with the desktop app. The first launch after an
app update can take longer while that runtime is prepared.

### Open a project from a terminal

With the desktop app already running on the same machine:

```bash
t3 app
```

This opens a new thread for the current directory and adds the project if
needed. Pass a path, such as `t3 app ../my-project`, to open another directory.
It requires the desktop app, so a standalone server or an SSH session is not
enough. If the command cannot reach the app, start or update the desktop app and
try again.

### Drop a folder on the sidebar

Drag one or more folders from Finder, Explorer, or your file manager onto the
sidebar. Each one opens as a project on this computer, the same as `t3 app`.
Files dropped on a thread still attach to that thread. Browsers do not share
folder paths, so in the web app use **Add project** instead.

## Mobile app

The mobile app remains an upstream-owned distribution lane. The store links
below describe that lane and do not show that a particular store build has been
validated against the current fork server protocol.

Install T3 Code from the
[App Store](https://apps.apple.com/us/app/t3-code-remote-claude-more/id6787819824) or
[Google Play](https://play.google.com/store/apps/details?id=com.t3tools.t3code).
The phone connects to a server on another machine. Follow
[remote access](./remote-access.md) to link it with a pairing URL.

Upstream Nightly builds require the beta mobile app; store releases cannot connect to
that Nightly protocol. This describes the upstream distribution channel, not validation
of a store or beta build against this fork. Nightly clients also show beta links as QR
codes in **Settings → About → Mobile app**.

- **iPhone and iPad:** TestFlight is invite-only.
- **Android:** download an APK from the
  [Android beta releases](https://github.com/pingdotgg/t3code/releases?q=android-beta-).

If the mobile app crashes during launch, open **Settings → Diagnostics** on the next
successful launch. It lists startup crashes from the last seven days, including the
error and component stack omitted from store crash reports. Copy the report when filing
an [exact-origin issue](https://github.com/JerkyTreats/t3code/issues). Review it before
sharing because error messages can quote values from the app.

## Providers

Open **Settings → Providers**, select the environment, and enable the providers you use. Installation and sign-in always happen on the **environment's machine**. The mobile app lists each account once for all your environments: tap one, then an environment, to turn it on, sign in, or change its settings and environment variables. **Add provider** adds another account or provider to the environments you choose. If Codex, Claude or Antigravity is missing on an environment, you can install it there as you sign in. The same page updates a provider that is behind, or shows the command to run when T3 Code can't update that installation.

| Provider           | Install and authenticate                                                                                                                | Guide                                     |
| ------------------ | --------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------- |
| **Codex**          | **Set up** on the Welcome page installs [Codex CLI](https://developers.openai.com/codex/cli) and signs in, or run `codex login`.        | [Codex](./providers-codex.md)             |
| **Claude**         | **Set up** on the Welcome page installs [Claude Code](https://claude.com/product/claude-code) and signs in, or run `claude auth login`. | [Claude](./providers-claude.md)           |
| **Grok Build**     | Enable Grok Build and sign in in Settings, or set `CURSOR_API_KEY`.                                                                     | [Grok Build](./providers-grok.md)         |
| **Antigravity**    | **Set up** on the Welcome page installs Google's CLI (or the managed runtime) and signs in with Google.                                 | [Antigravity](./providers-antigravity.md) |
| **OpenCode**       | Install [OpenCode](https://opencode.ai) and run `opencode auth login`.                                                                  | [OpenCode](./providers-opencode.md)       |
| **Kiro**           | Install [Kiro CLI](https://kiro.dev/docs/cli/) and run `kiro-cli login`.                                                                | [Kiro](./providers-kiro.md)               |
| **Pi**             | Install [Pi](./providers-pi.md) (Node.js 22.19+) and run `pi` → `/login`.                                                               | [Pi](./providers-pi.md)                   |
| **Muse Code**      | Install [Muse Code](https://dev.meta.ai/docs/muse-code) and run `muse login`.                                                           | [Muse Code](./providers-muse.md)          |
| **fx**             | Install [fx](https://fx.sh) and run `fx login`.                                                                                         | [fx](./providers-fx.md)                   |
| **GitHub Copilot** | Install the [Copilot CLI](./providers-copilot.md) (`npm install -g @github/copilot`), then sign in from the Welcome page or Settings.   | [GitHub Copilot](./providers-copilot.md)  |
| **ACP Registry**   | Add other agents in **Settings → Providers → Add provider → More agents**.                                                              | [ACP](./providers-acp.md)                 |

Provider CLIs must be on the server's `PATH`. If T3 Code cannot find one, set its
**Command** (or **Binary path**) in provider settings, especially when using a version manager.
Cursor's executable is `cursor-agent`, although its login command is
`agent login`. Codex connected through ChatGPT and Antigravity can use their
managed runtimes without a `PATH` entry.

T3 Code warns when a provider version has known compatibility problems with your
release. Check **Settings → Providers** on that environment for the recommended
version or range. When its package manager supports installing a specific version,
you can install the recommendation there. Otherwise use the provider's installer
on the environment's machine. An unlisted version is unverified.

When a provider CLI is behind its latest release, its provider card shows the
available version. **Update now** runs the installer that owns the CLI
(Homebrew, mise, or a global npm, pnpm, Yarn, Bun, Volta, or Vite+ install), or
the CLI's own update command when T3 Code cannot tell. Claude, Codex, and
OpenCode installs T3 Code cannot identify stay manual: update them through the
installer you used. T3 Code runs `mise upgrade`
only for a tool your mise config requests as `latest` when the provider's binary
path is a mise shim or under the tool's `installs/<tool>/latest` link; update a
pinned version, or a path into one version's directory, through mise yourself.
Update a CLI installed with Nix through Nix.
Cursor and Antigravity update with T3 Code. Homebrew and Chocolatey installs
compare against the version their package manager offers, which can trail the
npm release; update Claude installed with Chocolatey through Chocolatey.
These provider updates do not install or update T3 Code itself; replace the fork
runtime only through its exact-origin distribution.

The managed runtimes for Antigravity and for Codex connected through ChatGPT
first install the release T3 Code tested. When T3 Code finds a newer compatible
release, their setup in **Settings → Providers** offers an update.

Add another provider instance for a separate account or configuration. Each
instance can have its own environment variables, such as API keys or a custom
base URL. Mark secret values as sensitive. T3 Code does not display their
original values after saving.

For provider-specific setup and accounts, see [Codex](./providers-codex.md),
[Claude](./providers-claude.md), [OpenCode](./providers-opencode.md),
[Antigravity](./providers-antigravity.md), [Kiro](./providers-kiro.md),
[Pi](./providers-pi.md), [Muse Code](./providers-muse.md), [fx](./providers-fx.md),
and [GitHub Copilot](./providers-copilot.md).

### Provider check timeouts

If a working CLI times out during T3 Code's readiness check, increase its probe deadline (in milliseconds) in the server's environment (or its service override) and restart:

```bash
T3CODE_CODEX_PROBE_TIMEOUT_MS=60000 T3CODE_CLAUDE_PROBE_TIMEOUT_MS=60000 t3 serve
```

| Provider     | Environment variable                   |
| ------------ | -------------------------------------- |
| Codex        | `T3CODE_CODEX_PROBE_TIMEOUT_MS`        |
| Claude       | `T3CODE_CLAUDE_PROBE_TIMEOUT_MS`       |
| Grok Build   | `T3CODE_CURSOR_PROBE_TIMEOUT_MS`       |
| Antigravity  | `T3CODE_ANTIGRAVITY_PROBE_TIMEOUT_MS`  |
| Kiro         | `T3CODE_KIRO_PROBE_TIMEOUT_MS`         |
| fx           | `T3CODE_FX_PROBE_TIMEOUT_MS`           |
| Pi           | `T3CODE_PI_PROBE_TIMEOUT_MS`           |
| Muse Code    | `T3CODE_MUSE_PROBE_TIMEOUT_MS`         |
| OpenCode     | `T3CODE_OPENCODE_PROBE_TIMEOUT_MS`     |
| ACP Registry | `T3CODE_ACP_REGISTRY_PROBE_TIMEOUT_MS` |

## Next steps

- [User guide index](./README.md): overview of how T3 Code works.
- [Working with threads](./thread-sidebar.md): start tasks and organize parallel work.
- [Permission modes](./permission-modes.md): control when agents ask before acting.
- [Remote access](./remote-access.md): connect from another device.
- [Keeping a host available](./background-service.md): choose a supported host process.
- [Updating T3 Code](./updating.md): update exact-origin installations.
- [Managed policy](./managed-policy.md): configure T3 Code for everyone on a machine.
