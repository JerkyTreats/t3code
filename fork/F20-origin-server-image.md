# F20 Origin Server Image

Date: 2026-08-16
Status: active

## Intent

Build and verify a standalone non-root server image, then permit publication only to the exact origin GHCR namespace from exact origin main.

## Required Behavior

- The production image contains the current server, bundled web client, and the pinned Codex 0.159.0 provider runtime required by current upstream protocol compatibility.
- Frozen dependency installation selects the lockfile's platform packages. The image does not globally force native dependencies to compile against unprovided system libraries.
- The build and runtime stages use the digest-pinned Node.js 26.14.0 Debian Bookworm image that matches the repository engine pin, run as a non-root user, and expose explicit data and workspace volumes.
- Node 26 ships no Corepack. The build stage installs the pnpm 12.26.0 native Linux executable from a checksum-pinned package tarball and verifies its version before installing dependencies. The image workflow bootstraps scanner dependencies with the same checksum-pinned executable, verified before it runs, and the policy scanner rejects registry launchers such as `npx` in the package-write job.
- The server starts in headless mode as a non-root user and remains compatible with a read-only root filesystem when private temporary, data, and workspace mounts are supplied.
- Build context recursively excludes repository metadata, private configuration, environment files, package manager configuration, agent directories, runtime state, local plans, ledgers, skills, vendored references, build outputs, and dependency trees at any depth.
- One locally built image is the exact image that receives runtime smoke coverage and later publication tags.
- Published metadata includes an SBOM, maximum provenance, the full source revision, a unique build tag, and the moving main tag.
- Publication authority exists only in the dedicated image job for exact `JerkyTreats/t3code` main.
- The only allowed image namespace is `ghcr.io/jerkytreats/t3code-server`.
- Registry login and publication happen only after local policy and runtime smoke checks pass.
- Local verification and publication use the same digest-pinned Skopeo helper, verified as available for the target architecture.
- The source server is private workspace software. It exposes no npm-backed T3 service installation or self-update path.
- Image replacement is the supported update model for an image deployment.

## Protected Decisions

| Decision | Required behavior                                                                                                                                                                     | Owner and evidence                                                                        |
| -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| F20.D1   | Publish only the locally verified candidate to the exact-origin image namespace from exact-origin main                                                                                | Image workflow and workflow safety proofs                                                 |
| F20.D2   | Run the pinned server and provider image as a non-root user with explicit writable data and workspace boundaries                                                                      | Dockerfile contract and image smoke orchestration proofs                                  |
| F20.D3   | Report `desktop-managed` update capability only when the desktop shell owns the server; every headless and operator-managed runtime reports no in-app update capability               | `officialRuntimeUpdatePolicy.ts` and direct headless update rejection                     |
| F20.D4   | Replace headless runtimes through an authorized source deployment or exact-origin image replacement; never download, install, launch, or re-resolve T3 from a public package registry | `officialRuntimeInvocation.ts`, runtime update adapters, and non-registry guidance proofs |

## Current Owners

- `docker/t3code-server.Dockerfile`
- `.dockerignore`
- `.github/workflows/build-t3code-server-image.yml`
- `scripts/server-image-smoke.ts`
- `scripts/lib/server-image-workflow-safety.ts`
- `scripts/lib/release-workflow-safety.ts`
- `apps/server/src/fork/officialRuntimeUpdatePolicy.ts`
- `apps/server/src/cli/invocation.ts`
- `apps/server/src/cli/officialRuntimeInvocation.ts`

`officialRuntimeUpdatePolicy.ts` owns both advertised capability and update admission, including refusal guidance before any injected adapter runs. `cloud/selfUpdate.ts` translates that decision into the existing desktop preparation and commit effects. `officialRuntimeInvocation.ts` owns package-runner cache recognition and shell-safe follow-up formatting; `cli/invocation.ts` supplies current HostProcess and installation inputs. [Browser setup](../apps/server/src/preview/ServerBrowser.ts) directs recovery to the installed CLI. [SSH launch](../packages/ssh/src/tunnel.ts) checks the remote home owner and preserves a server that is still migrating.

The web `runtimeUpdateGuidance.ts` owner permits only desktop-controlled update capability. `versionSkew.ts` and `ServerUpdateAction.tsx` adapt it to current version comparison and presentation. Headless and legacy service descriptors show deployment-manager guidance. Onboarding commands use the already-installed runtime and never invoke a public package runner. The server workspace build CLI has no package publication subcommand.

Reconnect presentation uses that same owner: only idle desktop-managed runtimes may infer a lost update from a reconnect with version mismatch. Headless and legacy descriptors retain ordinary reconnect and manual update guidance. An actual running update retains its progress even if its capability descriptor disappears during reconnect; failed updates retain their failure and retry presentation.

## Upstream Substrate

- current server build and headless serve command
- bundled production web client
- server state and workspace path contracts
- default Codex provider settings
- pnpm frozen dependency graph

## Non Ownership Boundaries

- F20 does not authorize publication from a fork, tag, pull request, or non-main branch.
- F20 does not publish to an upstream namespace.
- F20 does not restore inherited npm, AUR, relay, preview, mobile, or release publication workflows.
- F20 does not fetch or install a replacement T3 runtime from a public package registry.
- F20 does not offer headless self-update capability or public package-runner launch guidance.
- F20 does not store credentials in the image or Docker build context.
- Local image smoke performs no registry login or push.

## Verification

- Workflow tests prove exact repository, ref, namespace, permissions, immutable action revisions, tag, provenance, SBOM, dependency bootstrap, and verification order.
- Dockerfile tests parse the executable instruction contract, including the exact Node.js 26.14.0 base digest and checksum-pinned pnpm executable, and reject unsafe extra build or runtime instructions.
- Context tests use the bounded Docker pattern forms accepted by the safety scanner to prove nested environment files, package manager configuration, agent directories, and local T3 state are excluded while representative build inputs remain included, including root `package.json` and `pnpm-workspace.yaml`. They also reject server userdata inclusion, unsupported pattern forms, and every negation rule.
- Runtime smoke proves HTTP readiness, non-root execution, default provider availability, state creation, writable volumes, read-only root compatibility, and residue-free cleanup.
- Signal tests prove bounded cleanup after interruption.
- Release scanning rejects every unapproved write permission, trigger, reusable workflow, action, command surface, credential, and upstream target.
- Runtime update tests prove the desktop-managed-or-null policy and reject direct headless update and commit paths.
- Invocation tests prove public package-runner caches are reused only through the quoted current executable and entry.

## Current Evidence

Source tests cover the exact Dockerfile instruction contract, Docker-compatible recursive protected-context matching, required build-input inclusion, exact-origin workflow authority, immutable actions, build-once promotion order, provenance, SBOM, cleanup, mocked runtime command orchestration, desktop-managed-or-null update policy, direct headless update rejection, and non-registry CLI guidance.

The exact-source local image passes actual build, HTTP startup, non-root identity, pinned provider availability, read-only root operation, writable mounts, signal handling and owned cleanup. The intake evidence binds OCI identity, provenance and commands to the tested source and distinguishes reused-byte cleanup probes. No image has been published or deployed. The Node.js 26.14.0 and pnpm 12.26.0 base has source contract evidence only; the actual image build and runtime smoke must pass on that base before any publication (user decision, 2026-10-23).

Upstream intake 2026-10-27 made a service-launcher-managed web server listen on private networks by default. The fork has no service launcher, so `t3 serve` keeps its unset default bind address unless an explicit host is configured, and the dependent test setup no longer reads launcher variables.

## Reconciliation Rule

Accept upstream server and web build inputs. Preserve the exact-origin publication boundary, build-once promotion, non-root runtime, provider availability, private build context, and local smoke.
