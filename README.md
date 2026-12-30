# T3 Code Fork

An unofficial fork based on the MIT-licensed [T3 Code](https://github.com/pingdotgg/t3code) source code. This project is not affiliated with, endorsed by, or maintained by T3 Tools, Inc. See [LICENSE](LICENSE) and [TRADEMARK.md](TRADEMARK.md).

## Overview

This repository maintains an opinionated fork of T3 Code, a multi-surface web, desktop, and mobile control surface for local and remote coding agents.

- Upstream `pingdotgg/t3code` is a read-only reconciliation source; fork changes land and publish on `origin` only.
- This fork runs from a source checkout, a packaged desktop build, or an exact-origin server image rather than the public npm registry or official upstream installers.
- Fork-owned contracts live under [`fork/`](fork) and are indexed in [patch.md](patch.md) so they remain explicit and testable across upstream intakes.

## Fork-Owned Capabilities

### Spatial Canvas And Live Pages

- [F32 Thread Canvas](fork/F32-thread-canvas.md): gives every thread an Excalidraw board behind its turns on web and desktop, with agent drawing MCP tools, live panel cards, element citation, and canvas mark delivery into turns.
- [F33 Page State](fork/F33-page-state.md): provides thread-scoped JSON documents that rendered HTML pages read and write live through `t3.state` and agents update through `page_state`.
- [F34 Workspace Canvas](fork/F34-workspace-canvas.md): adds project-level canvases with pinned peer chats, live cards, and sidebar waypoints without a turn spine.
- Rendered Markdown block editing in file previews and canvas cards, feeding concise user-edit diffs back into the next turn.

### Global Agent Instructions And Bundled Skills

- [F35 Global Agent Instructions](fork/F35-global-agent-instructions.md): environment-wide versioned cross-provider behavioral rules with strict thread-only `root-only` anti-recursion scoping, 4,000-byte per-rule budget enforcement, immutable rule snapshots, digest-pinned bundled skills such as [`skills/optima-review/SKILL.md`](skills/optima-review/SKILL.md), read-only passive triage analytics, and planted-defect skill evals under [`evals/optima-review`](evals/optima-review).

### Desktop, Linux, And Hosted Thread

- [F27 T3 Thread](fork/F27-t3-thread.md): standalone hosted Electron shell with isolated per-launch profiles, one-use WebSocket ticket admission, and a dedicated T3 Threads sidebar view.
- [F16 Official Linux Desktop Launcher](fork/F16-official-linux-desktop-launcher.md), [F02 Omarchy System Theme](fork/F02-omarchy-system-theme.md), [F03 Desktop Screenshot Capture](fork/F03-desktop-screenshot-capture.md), and [F01 Exact-Origin Desktop Release](fork/F01-exact-origin-desktop-release.md).

### Presentation, Preview, And Ordering

- [Project Activity Ordering](fork/sidebar-project-activity.md) and [Thread Conversation Order](fork/thread-conversation-order.md) anchored to user prompts and completed assistant responses across web, desktop, and mobile.
- [F22 Serialized Mermaid Rendering](fork/F22-serialized-mermaid-rendering.md) built on `pele` with visibility-gated mounting and theme-reactive CSS variable colors.
- [F23 Preview Browser Controls](fork/F23-preview-browser-controls.md), [F04 Composer Context Whitespace](fork/F04-composer-context-whitespace.md), and [Chat And Draft Presentation](fork/chat-and-draft-presentation.md).

### Origin Authority, Admin, And Persistence

- [F06 Exact-Origin Repository Identity](fork/F06-exact-origin-repository-identity.md) binding Git, pull request, and provider operations to exact `origin`.
- [F17 External Admin Authority](fork/F17-settings-admin.md) and [F20 Origin Server Image](fork/F20-origin-server-image.md).
- [Fork Persistence Compatibility](fork/persistence-compatibility.md) preserving fork migration lineage across upstream intakes without deleting legacy `state.sqlite`.

For the complete active inventory and retired features, see [patch.md](patch.md) and [fork/retired-features.md](fork/retired-features.md).

## Running From Source

Requirements:

- Node.js `24.13.1`
- pnpm `11.10.0`
- At least one supported coding-agent provider installed and authenticated

Install dependencies and launch development surfaces from a checkout:

```bash
pnpm install --frozen-lockfile
pnpm dev
```

Start the Electron desktop development shell with:

```bash
pnpm dev:desktop
```

Development servers use isolated worktree-local state rather than live user data. See [RUN.md](RUN.md) for setup and launch details.

## Verification

Required gates for source and build-input changes:

```bash
pnpm fmt
pnpm lint
pnpm typecheck
pnpm test
```

Run `pnpm lint:mobile` as well when native mobile code changes. Use `pnpm test` rather than `bun test`.

## Repository Map

- [patch.md](patch.md): active fork implementation index
- [`fork/`](fork): active feature contracts and compatibility specs
- [`docs/`](docs): product, architecture, and operations documentation
- [`governance/`](governance): commit, compatibility, fork isolation, privacy, and upstream reconciliation policies
- [RUN.md](RUN.md): source setup and run instructions
- [AGENTS.md](AGENTS.md) and [CONTRIBUTING.md](CONTRIBUTING.md): agent and contributor guidelines

## Attribution And License

- Source code is licensed under the MIT License; see [LICENSE](LICENSE).
- Inherited upstream work remains credited in Git history from [github.com/pingdotgg/t3code](https://github.com/pingdotgg/t3code).
- T3 Code trademarks, wordmarks, and branding belong to T3 Tools, Inc.; see [TRADEMARK.md](TRADEMARK.md).
