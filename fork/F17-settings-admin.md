# F17 External Admin Portal Device Authority

Date: 2026-09-05
Status: active

## Intent

The separately deployed Admin portal is the trusted device-administration authority for T3 Code environments. It authorizes new browser and Electron devices and manages their lifecycle through a narrow server API.

T3 Code owns the protected resource boundary. It does not own an embedded Admin product surface.

The portal credential is intentionally a high-value device-admission root. Its ability to issue a standard-client pairing credential is an explicit authority, not an accidental scope amplification. That authority must remain isolated from every unrelated T3 Code capability.

## Required Behavior

- Represent the portal as a persisted and signed authority class that cannot be inferred from generic scopes, labels, subjects, browser origins, or network location.
- Issue the portal credential only through an explicit operator command with a bounded lifetime and clear high-value credential handling.
- Require the portal authority class on every portal route. Generic access tokens, standard clients, administrative clients, cookies, and bootstrap credentials fail closed.
- Permit the portal to list privacy-safe browser and Electron device presence.
- Mark manageable devices with a durable server-issued class only when they consume a portal-created enrollment grant.
- Never derive lifecycle authority from client labels, device metadata, connection metadata, session method, or self-asserted product surface.
- Exclude headless operators and every client without the server-issued managed-device class from inventory and lifecycle mutation.
- Permit the portal to issue one-time standard-client pairing credentials with a server-owned fixed scope set.
- Permit the portal to enable, disable, and delete authorized devices with expected-revision checks.
- Permit the portal to list and revoke active pairing requests without returning their credentials.
- Treat device admission as transitive standard-client authority. Do not describe the portal credential as non-transitive or access-only.
- Deny the portal credential from WebSocket tickets, WebSocket upgrades, RPC methods, orchestration, terminals, files, Git, source control, providers, reviews, relay controls, server lifecycle, and settings.
- Keep portal endpoints behind a fail-closed route allowlist enforced before ordinary application dispatch.
- Accept portal authorization only through the dedicated server-to-server credential mode. Cookie-only and browser-origin calls fail closed.
- Deny portal credentials on the public session-state endpoint and every route outside the six-method allowlist.
- Apply no-store controls to every portal response, including errors and presence data.
- Keep pairing credentials one-time, atomically consumed, and persisted only as keyed digests.
- Never place a pairing credential or digest in inventory, streams, logs, traces, analytics, errors, or durable client state.
- Return only device identifier, optional label, device type, optional platform, authority state, connection state, creation time, last-connected time, and revision where a lifecycle mutation requires it.
- Never return session identifiers, subjects, granted scopes, network addresses, user agents, endpoint inventory, account relationships, orchestration state, or transport causes.
- Exclude the portal principal from the standard-device inventory.
- Recheck manageable-device eligibility inside every lifecycle write and return the same not-found result for ineligible and nonexistent clients.
- Commit disable and delete state before interrupting exact-device connections.
- Close an exact active session promptly when its credential is revoked.
- Bound portal credential lifetime, pairing credential lifetime, pairing creation rate, presence polling rate, and outstanding pairing requests.
- Treat Tailscale as a reachability control only. Application authorization remains authoritative.
- Keep the old embedded T3 Code Admin route, navigation, state, streams, and components absent.
- Keep legacy access inventory and plaintext pairing surfaces absent.

## Owner Modules

- `packages/contracts/src/auth.ts`
- `packages/contracts/src/environmentHttp.ts`
- `apps/server/src/auth/AdminAccess.ts`
- `apps/server/src/auth/DeviceAdministratorPolicy.ts`
- `apps/server/src/auth/ClientConnectionRegistry.ts`
- `apps/server/src/auth/EnvironmentAuth.ts`
- `apps/server/src/auth/PairingGrantStore.ts`
- `apps/server/src/auth/SessionAuthorityPolicy.ts`
- `apps/server/src/auth/SessionStore.ts`
- `apps/server/src/auth/http.ts`
- `apps/server/src/cli/auth.ts`
- `apps/server/src/persistence/AuthClients.ts`
- `apps/server/src/persistence/AuthPairingLinks.ts`
- `apps/server/src/persistence/AuthSessions.ts`
- `apps/server/src/persistence/Migration42Backup.ts`
- `apps/server/src/persistence/Migrations/042_ReconcileUpstreamAndSettingsAdmin.ts`
- `apps/server/src/persistence/Migrations/058_PairingEnrollmentClass.ts`

## Fork Seams

- explicit portal authority class
- fail-closed portal HTTP allowlist
- privacy-safe device projection
- fixed standard-device pairing issuance
- revisioned device lifecycle
- digest-only pairing persistence
- exact-session and exact-device revocation
- schema-inspecting migration convergence

## Non Ownership Boundaries

- The Admin portal user interface, browser state, deployment, and secret storage are owned by the separate portal project.
- T3 Code does not render or route an Admin settings product.
- Tailscale topology does not select application authority.
- OAuth, cloud inventory, provider identity, and relay identity do not imply portal authority.
- Standard clients cannot acquire portal authority through scope delegation.

## Upstream Reconciliation Rule

- Preserve current upstream authentication and client metadata substrate only when it can carry the explicit portal authority without widening it.
- Reject plaintext pairing persistence, credential inventory, legacy access streams, and generic access-scope aliases.
- Preserve historical migration 42 source unchanged. Continue explicit enrollment through append-only migration 58, whose nullable `client_management_class` column leaves every existing grant unclassified.
- The portal issuer alone sets `portal-managed-device`; atomic grant consumption returns the persisted value and session issuance copies it into the durable client row. Subject and presentation metadata never supply enrollment authority.
- Preserve upstream environment-specific cookie names, legacy cookie handoff, desktop session replacement, connected-session expiry visibility, metadata, and DPoP diagnostics.
- Take the private rollback snapshot whenever the highest journal identifier is below 42, even if a partial lineage already resembles the canonical schema.
- Prefer narrow HTTP adapters over adding portal behavior to general RPC or settings hosts.

## Verification

- An authorization matrix proves no credential, generic access credentials, cookies, bootstrap credentials, and standard clients cannot call portal routes.
- Portal tests prove the exact allowed route set and deny WebSocket tickets, WebSocket upgrades, every RPC method, and every unrelated HTTP domain.
- Pairing tests prove fixed standard scopes, one-time atomic consumption, expiry, revocation, rate limits, and outstanding-request bounds.
- Privacy tests prove exact response allowlists and the absence of credentials, scopes, sessions, subjects, network data, endpoints, and transport causes.
- Lifecycle tests cover enable, disable, delete, expected revisions, stale conflicts, post-commit disconnect, exact-session revocation, and restart durability.
- Lifecycle tests also prove portal-enrolled browser and Electron devices remain manageable while headless operator credentials stay invisible and untouchable even after spoofing connection metadata.
- Migration tests cover fresh databases, current upstream migration 41, released fork migration 41, partial lineages, journal-pending canonical schemas, repeated startup, transaction rollback, and backup restoration.
- Privacy tests prove credentials, digests, and private topology never enter responses, logs, traces, or analytics.
- Full repository gates and a fresh adversarial security review pass before canary use.

## Portal-Issued Scope Set

Upstream removed `AuthAdministrativeScopes` and folded `access:read`, `access:write` and
`relay:write` into `AuthStandardClientScopes`. Portal-issued pairing follows upstream and issues
`AuthStandardClientScopes` (user decision, 2026-10-23), so portal-enrolled devices can approve MCP
OAuth clients and manage T3 Connect relays like any standard client. Containment is the portal
lifecycle: revoking an unused pairing code, disabling a device and deleting a device each take
effect at once and disconnect its live connections. Devices enrolled before this change keep the
scopes they were issued until they re-enroll. Ordinary pairing (CLI pairing, pairing links and T3
Connect enrollment) also issues the widened standard set; the user accepted that on 2026-10-23.

## Compatibility Notes

The current intake accepts upstream granular permissions. Existing stored and signed scope bytes remain unchanged; historical broad grants do not gain newly split permissions. Clients that need the current standard grant re-enroll through a fresh portal-issued one-time pairing credential after cutover. This operator transition does not add a scope-rewrite shim. Portal authority remains a separate signed and persisted class. Every RPC rechecks current session admission before checking its exact permission or invoking a handler.

- Existing access-only portal credentials are invalid and must be rotated after deployment.
- Clients without the server-issued managed-device class must be re-enrolled through the external portal before it can manage their lifecycle. Existing explicitly enrolled clients retain that class through this intake.
- The portal HTTP paths may remain stable while their credential class and authorization semantics become stricter.
- The portal must treat its credential as a device-admission root and keep it outside browser state.
- Binary rollback after migration 42 requires restoration of the matching pre-migration 42 database snapshot.

## Proposal Trace

- Strengths, weaknesses, security tradeoffs, and repository fit were evaluated before this contract changed.
- Explicit user confirmation on 2026-08-22 approved the separate portal device-administrator model and removal of embedded T3 Code Admin.

## Protected Decisions And Isolation Evidence

| Decision                                                            | Durable owner                                                          | Mechanical adapters                                              | Focused evidence                                                                                                                                                                                                  |
| ------------------------------------------------------------------- | ---------------------------------------------------------------------- | ---------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| F17-D01 explicit external authority and signed persistence equality | `auth/SessionAuthorityPolicy.ts`                                       | `auth/SessionStore.ts`, `auth/EnvironmentAuth.ts`, `cli/auth.ts` | `SessionAuthorityPolicy.test.ts` executes issuance, reconstruction and claim agreement without the session host; `DeviceAdministratorAuthority.test.ts` proves signed persistence integration                     |
| F17-D02 six-route server-to-server admission and bounded polling    | `auth/DeviceAdministratorPolicy.ts`, `auth/authorizationCredential.ts` | `auth/http.ts`, broad HTTP dispatch                              | `DeviceAdministratorPolicy.test.ts` runs the same exact route and credential matrix against replacement hosts and exercises rate windows                                                                          |
| F17-D03 durable managed-device enrollment                           | `auth/PairingGrantStore.ts`, `persistence/AuthPairingLinks.ts`         | `auth/EnvironmentAuth.ts`, migration 58                          | `DeviceAdministratorAuthority.test.ts` closes and reopens the real database around portal issuance, grant consumption, and inventory; an identical spoofed subject stays unclassified                             |
| F17-D04 private inventory and revisioned lifecycle                  | `auth/AdminAccess.ts`, `persistence/AuthClients.ts`                    | six Admin HTTP handlers                                          | `AdminAccess.test.ts` and `DeviceAdministratorAuthority.test.ts` prove private keys, standard portal-issued scopes, hidden operators, stale conflicts, expiry and outstanding limits                              |
| F17-D05 post-commit exact connection teardown                       | `auth/ClientConnectionRegistry.ts`, `auth/SessionAuthorityPolicy.ts`   | `auth/SessionStore.ts`, WebSocket client and session guards      | `SessionAuthorityPolicy.test.ts` directly proves lifecycle admission and failure ordering; `AdminAccess.test.ts` and `DeviceAdministratorAuthority.test.ts` prove committed exact teardown and admission rechecks |
| F17-D06 pre42 rollback snapshot                                     | `persistence/Migration42Backup.ts`                                     | shared SQLite initialization in `persistence/Sqlite.ts`          | `Migration42Backup.test.ts` covers pending canonical schemas and restoration; `Sqlite.test.ts` migrates released fork 41 through the real startup adapter, closes, restores, and reopens journal 41               |

Paths in this table are relative to `apps/server/src` unless a migration or contract is named.

`SessionAuthorityPolicy.ts` owns authority fallback, portal issuance limits and credential mode,
managed-class selection, signed and persisted agreement, expiry, disabled and deleted client
admission, and transport exclusion. Its inputs are explicit claim and state records; it performs
no cryptographic verification, SQL access, metadata inference, or connection effects.

`SessionStore.ts` calls that owner when reconstructing authority and when preparing signed and
persisted fields. It retains cryptography, repository calls, upstream session replacement, metadata,
connection reference counting, and credential events as adapters or accepted substrate. The two
selected SessionStore conflicts therefore map owner-produced fields and preserve upstream
replacement mechanics rather than select authority policy. Direct replacement-host tests execute
those decisions without importing SessionStore.

The `server.ts` global HTTP adapter executes `guardDeviceAdministratorHttpRequest` before dispatch,
including public session, descriptor, OAuth, cloud and static handlers. The owner denies unrelated
routes even when a signed portal credential is revoked or expired. Every portal response installs
no-store headers before credential checks. A normal cookie cannot hide a portal bearer token.
Credential selection and all-token inspection share case-insensitive scheme and whitespace
normalization in `auth/authorizationCredential.ts`. The boundary wraps CORS, so portal-bearing
OPTIONS requests are denied with no-store before preflight can return. Ordinary preflight remains
available.

The `ws.ts` WebSocket adapter registers exact client and exact session guards, then calls
`SessionStore.assertClientAdmission` inside the guards before starting transport work. This closes
the gap between initial authentication and a concurrent disable, delete, or revoke. The server
lifetime owns one shared registry and one session-revocation subscription. Each later RPC and
subscription start calls the same persisted admission check before dispatch.

Same-runtime revocation signals interrupt the exact session immediately. Independent CLI runtimes
persist revocation through separate database connections and do not share that PubSub. One server
watcher checks the distinct active session identifiers one second after each completed pass, with
at most eight admission reads in flight and a one-second timeout per read. A denied admission
(unknown, revoked, expired, disabled, deleted or forbidden) closes only that session on that pass.
A timed-out or unreadable admission is unconfirmed, not denied: the session stays open and closes
only after 30 seconds of consecutive unconfirmed passes, with a warning. Treating a slow read as a
denial closed every client at once whenever the shared reader queued behind other work, and the
reconnect load prolonged the stall. The observation delay is the one-second interval plus queued
read batches and database execution, each read bounded by its timeout; it is not a universal
one-second teardown promise under load. RPC admission observes persisted revocation immediately
without waiting for that watcher. `server.test.ts` proves this with two independent real auth
runtimes over one fresh file database, an already-open RPC connection and live subscription,
clock-controlled observation, and a live peer that still completes RPC on its existing connection.
The disable test also keeps its subscription source open, so natural finite-stream completion
cannot substitute for revocation teardown. Registry tests cover shared checks, immediate denial
teardown, brief stalls and read failures that keep the session, grace-window teardown, and guard
cleanup.

Upstream routes session reads (`AuthSessions.getById`, `listActive`, pairing `listActive`) to the
read-only connection. Reads inside an open write transaction keep the writer, and WAL readers see
every committed revocation, so persisted admission through `getById` still observes
writer-committed state. Fork digest and client-row reads stay on the writer. The independent-runtime revocation proof passes after this
routing. The upstream startup gate rejects every request with 503 before routes exist, and the
global Admin boundary wraps every route, including new upstream routes, before dispatch. Upstream
no longer records a `client.connected` event, so reconnects are not counted. The hashed client owner
record and session connection metadata are recorded once, inside the exact guards after admission,
so a refused upgrade records nothing.

Upstream WebSocket tickets now carry an optional route audience and DPoP proof-key binding. The fork
one-use ticket nonce is consumed when the ticket is verified, before the audience and proof checks,
so a ticket that fails either check is spent. Proof replay is therefore refused as an unavailable
ticket rather than as a DPoP `replay` reason. Known limit, unchanged from accepted origin: upstream
media routes reuse one `media` ticket across requests, and the nonce is spent on the first.

Upstream guest thread sharing uses its own share-scoped cookie and guest routes. Guests are not
auth sessions or clients, never appear in the device inventory, and cannot satisfy the portal
authority class, so the six-route boundary and lifecycle teardown are unchanged. A share is not bound to the
device that created it: disabling that device leaves its guest links active until they expire after
24 hours or are closed. Linked
environments connect as MCP OAuth clients. Approval still requires a browser session holding
`access:write`, and the issued MCP client scopes never include access, relay or portal authority.
`T3-Mode-Limit` only narrows the approved mode ceiling.

`@t3tools/shared/nodeSqliteClient`, upstream environment identity, OAuth and DPoP machinery remain
upstream substrate. They do not select portal authority. Legacy access HTTP inventory, RPC streams,
and pairing-change streams remain absent. Private operator CLI listing and internal session
revocation events remain generic auth substrate.

When an operator revokes a Connect session, [EnvironmentAuth](../apps/server/src/auth/EnvironmentAuth.ts)
serializes revocation with renewal in that server process. [AuthSessions](../apps/server/src/persistence/AuthSessions.ts)
revokes the device's other Connect approvals for that proof key in the same statement, including
expired tokens eligible for outage renewal. Renewal rechecks the approval and client in the
transaction that issues the session, so revocation from a separate process also takes effect.
[Operator tests](../apps/server/src/auth/EnvironmentAuth.test.ts)
verify that separate pairings, other keys and later sign-ins keep their own authority.

[MCP endpoint admission](../apps/server/src/mcp/McpEndpointAdmission.ts) checks the credential
source and capability on every request, including DELETE. Each endpoint owns its session
registry. The ordinary endpoint serves orchestration, workflow, canvas and page state tools.
The preview endpoint serves browser tools and preview controls. The device endpoint serves
device tools. The pull-request endpoint serves pull requests, review guides and issues.
Preview and device access require provider credentials. Peer forwarding targets only `/mcp`,
so it cannot reach a fork peer's forge tools.

[Provider attachments](../packages/provider-core/src/server/mcpSession.ts) select servers by
granted capability. The ACP bridge keeps separate negotiated sessions and closes connections
whose credentials or endpoints change. Pi routes each registered tool and its alias through
the same authenticated connection. [AgentContextBudget](../apps/server/src/provider/AgentContextBudget.test.ts)
measures the registered toolkits together.

These focused tests prove owner behavior and replacement-host admission. The broad server
integration and full repository gates remain separate required evidence before acceptance.
