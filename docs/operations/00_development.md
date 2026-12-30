# Development

## First checkout

Install [Vite+](https://viteplus.dev/guide/) (`vp` provides the pinned Node version from `package.json`):

```sh
curl -fsSL https://vite.plus | bash
# Windows PowerShell: irm https://vite.plus/ps1 | iex
```

On Windows, an authorized clone of the exact `origin` repository needs Git's long-path support so
`.repos/` checks out cleanly. Pass `-c core.longpaths=true` to `git clone`. Cloning still requires
authorization for the exact source and destination.

From the repository root:

```sh
vp i
vp run dev --no-seed
```

Open the pairing URL printed by the dev runner (the bare origin does not authenticate a new browser). Prefer a container? See [Dev container](./01_devcontainer.md).

## Running dev servers

- `vp run dev` (server + web), `vp run dev:desktop` (Electron), `vp run dev:server`, `vp run dev:web`. See [apps/mobile/README.md](../../apps/mobile/README.md) for mobile.
- To hot reload a trusted worktree in the desktop app you already have open, run `vp run dev:web` in that worktree and paste its **Local** URL into **View → Use Custom Frontend…**. This starts only Vite. The checkout needs the desktop frontend plugin in its Vite config and a compatible desktop bridge and server API. See [custom frontends](../user/custom-frontends.md) for LAN and Tailscale setup, verification and recovery.
- Pass flags after the task name. Use `vp run dev --help` for options and `vp run dev --dry-run` to check the selected ports and base directory without starting a server. Read actual ports from the running server's `[dev-runner]` output (`T3CODE_PORT_OFFSET` / `T3CODE_DEV_INSTANCE` override).
- **Resource monitor:** First start builds `native/resource-monitor` via Cargo when missing; without Rust, dev starts without process telemetry.
- **Sharing:** With explicit authorization, `vp run dev --no-seed --share` exposes the web port over Tailscale and prints a pairing URL. Add `--built` to serve `apps/web/dist` via `vp build --watch` (no HMR, faster over slow links). Never set `VITE_HTTP_URL` or `VITE_WS_URL` in dev—Vite proxies `/api` and `/ws` single-origin.
- **Startup profiling:** `vp run profile:startup` captures the first 20 s of Node processes under `.t3/startup-profiles/<timestamp>`.

### Dev state

Never serve from `~/.t3/userdata`. The [dev runner](../../scripts/dev-runner.ts) selects the home.
The [server](../../apps/server/src/config.ts) chooses the state directory inside it.
An isolated `--home-dir <home>` overrides both defaults and uses `<home>/userdata`. Only the linked worktree’s own `.t3` home seeds automatically.

- **Linked worktree** — the default `<worktree>/.t3/userdata` takes precedence over `T3CODE_HOME`. First start seeds an empty worktree from a read-only snapshot of the live database if it is at most 500 MiB. Use `--no-seed` or `T3CODE_DEV_SEED=0` unless the user authorized that copy under the [test data rules](../../AGENTS.md#test-data).
- **Plain clone or main checkout** — the default is `~/.t3/dev`. Passing `~/.t3/dev` as the home would add an extra directory.
- **Manual refresh** — obtain explicit authorization for the source, fields, destination and retention before copying live data. The [migration](../../apps/server/scripts/migrate-dev-db.ts) replaces the destination and needs room for the full snapshot before pruning. Its `--base-dir` and the runner's `--home-dir` must name the same isolated home.

### Measure history reads locally

Set `T3CODE_DEBUG_HISTORY_READS=1` in the **server process** environment and restart that server. For a supervised process, set it in the supervisor’s environment. Only the exact value `1` enables the probe. Unset it and restart to stop. Existing files remain on disk.

Each minute and on clean shutdown, the server appends one aggregate to `debug/history-reads.ndjson` next to the database, with up to three numbered backups at 4 MiB per file. The probe has no upload path. It keeps source thread IDs in memory for a batched read-only lookup. It writes no IDs, titles, search terms, commands, tool names or content.

- `requests` counts calls by route. `open` counts accepted client open signals and skips receipt replays and plain read marks. Windows, snapshots, history and work pages can load automatically.
- `groups` counts rows by route, item kind, source thread (root, fork or subagent), item age and thread inactivity. Both ages use last update time. Inherited rows count against their source. Tasks delegated from a linked environment count as subagents. If the thread changed after the first read in a group, inactivity is unknown.
- `outputs` counts command and tool rows with output present on detail requests, completed command subscriptions and exports. Completed command subscriptions include guest reads and count the text returned. Results can be clipped. Keep exports separate. Agent rows count after response limits, task result lookups count internal reads, and handoffs count selected rows before delivery.
- Check `droppedRows`, `lostIntervals`, missing time ranges and unknown groups before using a low count. The probe limits each batch to 4,096 distinct counter keys. It cannot see local cache hits, prove a person read an output, or establish that deletion is safe.

### Replay provider

`vp run dev` registers `Replay (dev)` ([dev-replay-agent.ts](../../apps/server/scripts/dev-replay-agent.ts)), a local ACP agent that streams recorded transcripts without calling a paid model. Add scenarios under `SCENARIOS` pointing at a generic ACP fixture (`registry_transcript.ndjson`) or a file in `apps/server/scripts/dev-replay`.

Subagents and background shells only exist on ACP v2. To see them, add another local ACP agent in Settings → Providers with command `node` and arguments `apps/server/scripts/dev-replay-agent.ts --acp-v2` (absolute path), then pick its `Subagents` or `Background shell` model.

### Reusable dev credential

Only use this on a hostname where you trust every service (browsers share cookies across ports on the same hostname). Generate one secret once and put it in the main checkout's gitignored `.env` (which `t3.json` links into worktrees):

```sh
openssl rand -hex 32
# Add to .env: T3CODE_DEV_AUTH_TOKEN=<value>
```

Restart the authorized shared server with `vp run dev --no-seed --share` and open its printed pairing URL once per browser profile. Never commit or publish the token or startup URLs. Desktop and non-dev servers ignore it; see [environment auth](../internals/04_environment-auth.md#reusable-dev-credential).

## Checks

- `vp run check:changed` — CI's fast checks for your branch (format, lint, knip, i18n catalogs, lint and type check of the affected packages, nearby tests, and React Compiler coverage).
- Focused iteration: `vp test run <files>`, `vp run check <paths>`, `vp run knip:check`, `vp run lint:mobile`.
- `apps/web` uses real Chromium (`*.browser.test.{ts,tsx}`) for DOM/React tests (no jsdom) and Node for `*.test.ts`.
- `vp run check` is the one static check: format, lint, type errors and the Effect rules in Oxlint's type-aware pass, plus `astro check` for `apps/marketing`. Pass paths to check part of the workspace. It runs `effect-tsgo vp check`, the Effect build of Oxlint; stock `vp lint` and `vp check` reject the config's `effecttsgo` plugin. On Windows, open the workspace through WSL for VS Code's `.vscode/tsdk/tsgo`.

## Desktop artifacts

Unsigned local builds write to `release/`:

```sh
vp run dist:desktop:dmg
vp run dist:desktop:linux
vp run dist:desktop:win
# Linux ARM64: vp run dist:desktop:artifact --platform linux --target AppImage --arch arm64
```

Run `vp run dist:desktop:artifact --help` for `--arch`, `--signed`, and `--keep-stage`.

For a self-contained Android APK and its canonical local artifact location, see
[local Android builds](./android-builds.md).

`pnpm build` compiles the web, server, and Electron code. It does not package or
install the desktop application used by a `.desktop` launcher. A build and
deployment that includes desktop clients must also package an artifact, verify
it, install it through the managed launcher, and check the installed client's
readiness. Keep server and desktop deployment results separate.

Local artifact builds are unsigned by default and write to `release/`:

```sh
vp run dist:desktop:dmg
vp run dist:desktop:linux
vp run dist:desktop:win
```

`dist:desktop:linux` targets x64. For a native Linux ARM64 build, run:

```sh
vp run dist:desktop:artifact --platform linux --target AppImage --arch arm64
```

DMGs default to the host architecture. Use `--arch` to choose another target and `--keep-stage`
to retain packaging files for inspection. Run `vp run dist:desktop:artifact --help` for other
options.

### Deploy the Linux desktop client

Build in a separate detached worktree at the same clean, committed revision
selected for the server. Packaging rebuilds web and server outputs, so never
run it inside an active server deployment. Package
the AppImage and verify its adjacent descriptor before installing those exact
bytes:

```sh
pnpm dist:desktop:linux
pnpm test:desktop-artifact-smoke -- \
  release/T3-Code.AppImage \
  release/T3-Code.AppImage.release.json
node scripts/install-linux-desktop.mjs \
  --artifact release/T3-Code.AppImage \
  --descriptor release/T3-Code.AppImage.release.json \
  --production-server-url https://server.example.test \
  --staging-server-url https://staging.example.test
```

Use the actual generated filenames. Supply the staging URL when maintaining
both managed desktop channels. The installer updates their `.desktop` entries,
URL handler, user services, and content-addressed artifact pointer. Retain the
prior artifact for rollback. Existing Electron processes keep running their
previous package until they exit.

After installation, stop each affected desktop user service and launch each
channel through its installed `.desktop` entry or managed launcher. Require
readiness to match the new commit and artifact hash, and verify process ownership
against the channel's user service. Check that each client selects its intended
server and retains its separate profile. A healthy server does not prove that
the installed Electron package was updated.

An environment with a dedicated staging artifact manager should use that
manager's rebuild and verification commands instead. Inspect the installed
effective service, including systemd drop-ins, and launcher first so verification checks the artifact actually used
by the `.desktop` entry.

### Linux AppImage prerequisites

Build on Linux (the browser-secret helper links against `libsecret`). Install Rust stable (`rustup`), C/C++ build tools, `libsecret` dev headers, `pkg-config`, ImageMagick, and Electron runtime libs (`gtk3`, `nss`, `alsa`, `gbm`):

```sh
# Ubuntu 24.04 / Debian 13 (on 22.04/Debian 12 use libgtk-3-0 and libasound2)
sudo apt-get install build-essential libsecret-1-dev pkg-config imagemagick libgtk-3-0t64 libnss3 libasound2t64 libgbm1

# Fedora
sudo dnf install gcc gcc-c++ make libsecret-devel pkgconf-pkg-config ImageMagick gtk3 nss alsa-lib mesa-libgbm

# Arch
sudo pacman -S base-devel libsecret pkgconf imagemagick gtk3 nss alsa-lib mesa
```

### macOS DMG prerequisites

Install Xcode Command Line Tools (`xcode-select --install`) and Rust. For cross-arch/universal builds:

```sh
rustup target add aarch64-apple-darwin x86_64-apple-darwin
```

### Windows installer prerequisites

Install Rust, Python 3, and Visual Studio Build Tools (**Desktop development with C++**, Windows SDK, MSVC build tools, Spectre-mitigated libraries), then add the Rust target:

```powershell
rustup target add x86_64-pc-windows-msvc   # or aarch64-pc-windows-msvc
```

WSL support also requires passing the Linux CLI archive via `--wsl-runtime`; see the [release runbook](./03_release.md). For signing and macOS passkeys, see [release](./03_release.md) and [Connect setup](./02_connect-setup.md#desktop-passkeys).
