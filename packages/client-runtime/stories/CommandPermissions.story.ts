import {
  AuthAccessReadScope,
  AuthAccessWriteScope,
  AuthEnvironmentMaintainScope,
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
  AuthProvidersManageScope,
  AuthSettingsWriteScope,
  AuthSourceControlWriteScope,
  AuthTerminalOperateScope,
} from "@t3tools/contracts/auth";
import {
  EnvironmentId,
  ProjectId,
  ScheduledTaskId,
  ThreadId,
} from "@t3tools/contracts/baseSchemas";
import type { PeerLinkSummary } from "@t3tools/contracts/peerLink";
import { PersistentAgentId } from "@t3tools/contracts/persistentAgents";
import { WS_METHODS } from "@t3tools/contracts/rpc";
import { describe, expect, it } from "@effect/vitest";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import * as EnvironmentSupervisor from "../src/connection/supervisor.ts";

import {
  BearerConnectionCredential,
  BearerConnectionProfile,
  BearerConnectionRegistration,
} from "../src/connection/catalog.ts";
import { BearerConnectionTarget } from "../src/connection/model.ts";
import * as EnvironmentSessions from "../src/state/environmentSessions.ts";
import {
  canSavePersistentAgent,
  createPersistentAgentCommands,
} from "../src/state/fork/persistentAgents.ts";
import { isUnknownRequestTag } from "../src/state/server.ts";
import { createEnvironmentSessionAtoms } from "../src/state/session.ts";
import { awaitAtom, awaitAtomSuccess, makeAtomRuntime } from "../testkit/story/Runner.ts";
import * as Story from "../testkit/story/Story.ts";

const { Commands } = Story;

const PEER_SUMMARY: PeerLinkSummary = {
  environmentId: EnvironmentId.make("peer"),
  label: "Box",
  urls: ["https://box.example.test"],
  access: "auto",
  linkedAt: DateTime.makeUnsafe("2026-10-01T12:00:00Z"),
  expiresAt: DateTime.makeUnsafe("2026-10-31T12:00:00Z"),
  lastReachedAt: null,
  lastError: null,
  status: "reachable",
};

describe("Spec: Command Permissions and Scope Enforcement", () => {
  it.effect(
    "enforces per-environment isolation, memoization, and static single- and multi-scope grants",
    () => {
      const target = Commands.host("target", { label: "Target Host" });
      const other = Commands.host("other", { label: "Other Host" });
      const staticCases = [
        { method: WS_METHODS.serverRefreshProviders, scope: AuthOrchestrationReadScope },
        { method: WS_METHODS.serverReclaimDatabaseSpace, scope: AuthEnvironmentMaintainScope },
        { method: WS_METHODS.providerMcpSignInStart, scope: AuthProvidersManageScope },
        { method: WS_METHODS.workflowsSaveDefinition, scope: AuthTerminalOperateScope },
        { method: WS_METHODS.peerLinksAnswerRequest, scope: AuthAccessWriteScope },
      ] as const;
      const secretScopes = [AuthSettingsWriteScope, AuthProvidersManageScope] as const;

      return Story.make({
        name: "permissions-static-and-multi-scope",
        hosts: [target, other],
      })(
        Commands.connect(target),
        Commands.connect(other),
        Commands.grant(target, [AuthOrchestrationOperateScope]),
        Commands.grant(other, []),

        // Per-environment isolation and referential memoization of permissionAtom.
        Commands.expectAllowed(target, WS_METHODS.scheduledTasksDelete, { memoized: true }),
        Commands.expectDenied(other, WS_METHODS.scheduledTasksDelete),

        // Representative static single-scope commands.
        ...staticCases.flatMap(({ method, scope }) => [
          Commands.grant(target, [AuthOrchestrationOperateScope]),
          Commands.expectDenied(target, method, { requiredPermission: scope }),
          Commands.grant(target, [scope]),
          Commands.expectAllowed(target, method),
          Commands.expectDenied(other, method),
          Commands.grant(target, []),
          Commands.expectDenied(target, method),
        ]),

        // Multi-scope command requires every listed grant.
        Commands.grant(target, [AuthOrchestrationOperateScope]),
        Commands.expectDenied(target, WS_METHODS.serverCheckSecretSource),
        ...secretScopes.flatMap((missing) => [
          Commands.grant(
            target,
            secretScopes.filter((scope) => scope !== missing),
          ),
          Commands.expectDenied(target, WS_METHODS.serverCheckSecretSource),
        ]),
        Commands.grant(target, secretScopes),
        Commands.expectAllowed(target, WS_METHODS.serverCheckSecretSource),
      );
    },
  );

  it.effect(
    "evaluates dynamic input scopes and distinguishes exact empty permissions from legacy fallbacks",
    () => {
      const target = Commands.host("target", { label: "Target Host" });
      const threadId = ThreadId.make("thread");
      const prepareInput = { cwd: "/repo", reference: "123", mode: "worktree", threadId };
      const stackedActions = [
        "commit",
        "push",
        "commit_push",
        "create_pr",
        "commit_push_pr",
      ] as const;

      return Story.make({ name: "permissions-dynamic-and-legacy-grants", hosts: [target] })(
        Commands.connect(target),

        Commands.grant(target, [AuthOrchestrationOperateScope]),
        Commands.expectDenied(target, WS_METHODS.vcsInit, {
          requiredPermission: AuthSourceControlWriteScope,
        }),

        Commands.grant(target, [AuthSourceControlWriteScope]),
        Commands.expectAllowed(target, WS_METHODS.vcsInit),
        Commands.expectDenied(target, WS_METHODS.gitPreparePullRequestThread, {
          input: prepareInput,
          requiredScope: AuthOrchestrationOperateScope,
        }),
        Commands.expectAllowed(target, WS_METHODS.gitPreparePullRequestThread, {
          input: { ...prepareInput, threadId: undefined },
        }),
        ...stackedActions.flatMap((action) => {
          const input = { actionId: "action", cwd: "/repo", action };
          const withThread = { ...input, threadId };
          const readsThread = action === "create_pr" || action === "commit_push_pr";
          return [
            Commands.expectAllowed(target, WS_METHODS.gitRunStackedAction, { input }),
            readsThread
              ? Commands.expectDenied(target, WS_METHODS.gitRunStackedAction, {
                  input: withThread,
                  requiredPermission: AuthOrchestrationReadScope,
                })
              : Commands.expectAllowed(target, WS_METHODS.gitRunStackedAction, {
                  input: withThread,
                }),
          ];
        }),

        Commands.grant(target, [AuthSourceControlWriteScope, AuthOrchestrationOperateScope]),
        Commands.expectAllowed(target, WS_METHODS.gitPreparePullRequestThread, {
          input: prepareInput,
        }),

        Commands.grant(target, [AuthSourceControlWriteScope, AuthOrchestrationReadScope]),
        ...stackedActions.map((action) =>
          Commands.expectAllowed(target, WS_METHODS.gitRunStackedAction, {
            input: { actionId: "action", cwd: "/repo", action, threadId },
          }),
        ),

        // Exact empty permissions deny; legacy omitted permissions and default host scopes fall back.
        Commands.setSession(target, {
          authenticated: true,
          scopes: [AuthOrchestrationOperateScope],
          permissions: [],
        }),
        Commands.expectDenied(target, WS_METHODS.vcsInit, {
          requiredPermission: AuthSourceControlWriteScope,
          requiredScope: AuthOrchestrationOperateScope,
        }),

        Commands.setSession(target, {
          authenticated: true,
          scopes: [AuthOrchestrationOperateScope],
        }),
        Commands.expectAllowed(target, WS_METHODS.vcsInit),

        Commands.setSession(target, null, { defaultScopes: [AuthOrchestrationOperateScope] }),
        Commands.expectAllowed(target, WS_METHODS.vcsInit),
      );
    },
  );

  it.effect("suspends authorize while initial /api/auth/session is still in flight", () => {
    const target = Commands.host("target", { label: "Target Host" });

    return Story.make({ name: "permissions-gated-initial-session", hosts: [target] })(
      Commands.connect(target),
      Commands.gateSession(target, [AuthOrchestrationOperateScope]),
      Commands.authorize(target, WS_METHODS.scheduledTasksDelete, "start"),
      Commands.releaseSessionGate(target),
      Commands.authorize(target, WS_METHODS.scheduledTasksDelete, "await"),
    );
  });

  it.effect(
    "denies on session HTTP failure or unauthenticated state and preserves grants while refreshing",
    () => {
      const target = Commands.host("target", { label: "Target Host" });

      return Story.make({ name: "permissions-session-lifecycle-states", hosts: [target] })(
        Commands.connect(target),

        Commands.setSession(target, { httpStatus: 500 }, { expectTag: "Failure" }),
        Commands.expectDenied(target, WS_METHODS.scheduledTasksDelete),

        Commands.setSession(
          target,
          {
            authenticated: false,
            scopes: [AuthOrchestrationOperateScope],
            permissions: [AuthOrchestrationOperateScope],
          },
          { expectTag: "Success" },
        ),
        Commands.expectDenied(target, WS_METHODS.scheduledTasksDelete),

        Commands.grant(target, [AuthOrchestrationOperateScope], { expectTag: "Success" }),
        Commands.expectAllowed(target, WS_METHODS.scheduledTasksDelete),

        Commands.gateSession(target, [AuthOrchestrationOperateScope], { refresh: true }),
        Commands.expectAllowed(target, WS_METHODS.scheduledTasksDelete),
        Commands.releaseSessionGate(target, { awaitSettled: true }),
      );
    },
  );

  it.effect("guards persistent agent content and preserves edits after a revision conflict", () => {
    const target = Commands.host("target");
    const other = Commands.host("other");
    const methods = [
      WS_METHODS.persistentAgentList,
      WS_METHODS.persistentAgentRead,
      WS_METHODS.persistentAgentSave,
      WS_METHODS.persistentAgentDelete,
    ];
    const projectId = ProjectId.make("project");
    const id = PersistentAgentId.make("agent");
    const summary = {
      id,
      projectId,
      revision: 3,
      homeThreadId: ThreadId.make("home"),
      name: "Reviewer",
      allowDelegation: false,
    };
    const scopes = [AuthSettingsWriteScope, AuthProvidersManageScope] as const;

    return Story.make({ name: "permissions-persistent-agents", hosts: [target, other] })(
      Commands.connect(target),
      Commands.connect(other),
      ...scopes.flatMap((missing) => [
        Commands.grant(
          target,
          scopes.filter((scope) => scope !== missing),
        ),
        ...methods.map((tag) =>
          Commands.expectDenied(target, tag, { requiredPermission: missing }),
        ),
      ]),
      Commands.grant(target, scopes),
      Commands.grant(other, [AuthSettingsWriteScope]),
      ...methods.map((tag) => Commands.expectAllowed(target, tag)),
      Story.do("edit a profile in one environment and try the same ID in another", (state) =>
        Effect.gen(function* () {
          const host = state.host(target);
          const runtime = yield* makeAtomRuntime(state);
          const agents = createPersistentAgentCommands(runtime, isUnknownRequestTag);
          const registry = state.atomRegistry;
          const editor = agents.editor(registry, {
            environmentId: target.environmentId,
            projectId,
          });
          yield* AtomRegistry.mount(registry, editor.stateAtom);
          const saved: Array<unknown> = [];
          host.setRpcHandler(WS_METHODS.persistentAgentList, ({ socket, request }) =>
            Effect.sync(() => socket.sendExitSuccess(request.id, [summary])),
          );
          host.setRpcHandler(WS_METHODS.persistentAgentRead, ({ socket, request }) =>
            Effect.sync(() =>
              socket.sendExitSuccess(request.id, {
                ...summary,
                revision: 4,
                instructions: "Review",
                memory: "Earlier note",
              }),
            ),
          );
          host.setRpcHandler(WS_METHODS.persistentAgentSave, ({ socket, request }) =>
            Effect.sync(() => {
              saved.push(request.payload);
              socket.sendExitFail(request.id, { _tag: "PersistentAgentError", message: "Stale" });
            }),
          );

          yield* Effect.promise(() => editor.refresh());
          expect(registry.get(editor.stateAtom).items).toEqual([summary]);
          expect(host.sockets[0]!.sentRequests(WS_METHODS.persistentAgentRead)).toHaveLength(0);
          yield* Effect.promise(() => editor.edit(id));
          editor.update({ memory: "", name: "  Revised  " });
          const draft = registry.get(editor.stateAtom).draft!;
          expect(canSavePersistentAgent(draft, false)).toBe(true);
          expect(canSavePersistentAgent({ ...draft, allowDelegation: true }, false)).toBe(false);
          const relink = { ...draft, homeThreadId: ThreadId.make("replacement") };
          expect(canSavePersistentAgent(relink, false)).toBe(false);
          expect(canSavePersistentAgent(relink, true)).toBe(true);
          yield* Effect.promise(() => editor.save());
          expect(saved).toEqual([
            {
              projectId,
              homeThreadId: summary.homeThreadId,
              existing: { id, revision: 4 },
              name: "Revised",
              instructions: "Review",
              memory: "",
              allowDelegation: false,
            },
          ]);
          expect(registry.get(editor.stateAtom)).toMatchObject({
            error: "Stale",
            busy: false,
            draft: { name: "  Revised  ", memory: "", existing: { id, revision: 4 } },
          });

          const denied = yield* agents.read
            .run(registry, { environmentId: other.environmentId, input: { projectId, id } })
            .pipe(Effect.flip);
          expect(denied).toMatchObject({
            _tag: "EnvironmentAuthorizationError",
            requiredPermission: AuthProvidersManageScope,
          });
          expect(registry.get(agents.read.permissionAtom(other.environmentId))).toBe(false);
          expect(registry.get(agents.deniedAtom(other.environmentId))).toBe(true);
          const deniedEditor = agents.editor(registry, {
            environmentId: other.environmentId,
            projectId,
          });
          yield* AtomRegistry.mount(registry, deniedEditor.stateAtom);
          expect(registry.get(deniedEditor.stateAtom).draft).toBeNull();
          deniedEditor.create(summary.homeThreadId);
          deniedEditor.update({ name: "New" });
          yield* Effect.promise(() => deniedEditor.save());
          expect(registry.get(deniedEditor.stateAtom)).toMatchObject({
            error: expect.any(String),
            draft: { existing: null, allowDelegation: false, memory: "", instructions: "" },
          });
          const socket = state.host(other).sockets[0]!;
          expect(socket.sentRequests(WS_METHODS.persistentAgentRead)).toHaveLength(0);
          expect(socket.sentRequests(WS_METHODS.persistentAgentSave)).toHaveLength(0);
        }),
      ),
    );
  });

  it.effect("keeps an agent draft through a failed grant lookup and saves after reconnect", () => {
    const target = Commands.host("target");
    const { environmentId } = target;
    const projectId = ProjectId.make("project");
    const summary = {
      id: PersistentAgentId.make("agent"),
      projectId,
      revision: 1,
      homeThreadId: ThreadId.make("home"),
      name: "Reviewer",
      allowDelegation: true,
    };
    return Story.make({ name: "persistent-agent-reconnect", hosts: [target] })(
      Commands.connect(target),
      Commands.grant(target, [AuthSettingsWriteScope, AuthProvidersManageScope]),
      Story.do("recover the editor, then save and remove the profile", (state) =>
        Effect.gen(function* () {
          const host = state.host(target);
          const registry = state.atomRegistry;
          const runtime = yield* makeAtomRuntime(state);
          const agents = createPersistentAgentCommands(runtime, isUnknownRequestTag);
          const editor = agents.editor(registry, { environmentId, projectId });
          const session = createEnvironmentSessionAtoms(runtime).sessionStateAtom(environmentId);
          const allowed = agents.list.permissionAtom(environmentId);
          const denied = agents.deniedAtom(environmentId);
          yield* AtomRegistry.mount(registry, editor.stateAtom);
          yield* AtomRegistry.mount(registry, allowed);
          yield* AtomRegistry.mount(registry, denied);
          yield* awaitAtomSuccess(registry, session);
          expect(registry.get(allowed)).toBe(true);

          host.setRpcHandler(WS_METHODS.persistentAgentList, ({ socket, request }) =>
            Effect.sync(() =>
              socket.sendExitDie(request.id, `Unknown request tag: ${request.tag}`),
            ),
          );
          yield* Effect.promise(() => editor.refresh());
          expect(registry.get(editor.stateAtom).error).toBe(
            "Update T3 Code on this environment to manage agents.",
          );
          host.setRpcHandler(WS_METHODS.persistentAgentList, ({ socket, request }) =>
            Effect.sync(() => socket.sendExitSuccess(request.id, [])),
          );
          yield* Effect.promise(() => editor.refresh());
          expect(registry.get(editor.stateAtom)).toMatchObject({ loaded: true, error: null });
          editor.create(summary.homeThreadId);
          editor.update({
            name: "Reviewer",
            instructions: "Review",
            memory: "Note",
            allowDelegation: true,
          });
          const draft = registry.get(editor.stateAtom).draft!;
          expect(canSavePersistentAgent(draft, false)).toBe(false);
          host.setHttpHandler("/api/auth/session", () =>
            Effect.succeed(new Response(null, { status: 500 })),
          );
          registry.refresh(session);
          yield* awaitAtom(registry, session, (value) => value._tag === "Failure");
          expect(registry.get(allowed)).toBe(false);
          expect(registry.get(denied)).toBe(false);
          host.setHttpHandler("/api/auth/session", undefined);
          registry.refresh(session);
          yield* awaitAtomSuccess(registry, session);
          expect(registry.get(allowed)).toBe(true);
          expect(registry.get(editor.stateAtom).draft).toEqual(draft);

          const profile = { ...summary, instructions: "Review", memory: "Note" };
          host.setRpcHandler(WS_METHODS.persistentAgentSave, ({ socket, request }) =>
            Effect.sync(() => socket.sendExitSuccess(request.id, profile)),
          );
          host.setRpcHandler(WS_METHODS.persistentAgentRead, ({ socket, request }) =>
            Effect.sync(() => socket.sendExitSuccess(request.id, profile)),
          );
          host.setRpcHandler(WS_METHODS.persistentAgentDelete, ({ socket, request }) =>
            Effect.sync(() => socket.sendExitSuccess(request.id)),
          );
          yield* Effect.promise(() => editor.save());
          expect(registry.get(editor.stateAtom).items).toEqual([summary]);
          expect(registry.get(editor.stateAtom).draft).toBeNull();
          yield* Effect.promise(() => editor.edit(summary.id));
          editor.update({ memory: "", allowDelegation: false });
          expect(canSavePersistentAgent(registry.get(editor.stateAtom).draft!, false)).toBe(true);
          const edited = { ...summary, revision: 2, allowDelegation: false };
          host.setRpcHandler(WS_METHODS.persistentAgentSave, ({ socket, request }) =>
            Effect.sync(() =>
              socket.sendExitSuccess(request.id, { ...edited, instructions: "Review", memory: "" }),
            ),
          );
          yield* Effect.promise(() => editor.save());
          expect(registry.get(editor.stateAtom).items).toEqual([edited]);
          yield* Effect.promise(() => editor.remove(edited));
          expect(registry.get(editor.stateAtom).items).toEqual([]);
          expect(host.sockets[0]!.sentRequests(WS_METHODS.persistentAgentDelete)).toMatchObject([
            { payload: { projectId, id: summary.id, revision: 2 } },
          ]);
        }),
      ),
    );
  });

  it.effect("guards peerLinks link and unlink commands per environment", () => {
    const target = Commands.host("target", { label: "Target Host" });
    const other = Commands.host("other", { label: "Other Host" });
    const linkInput = {
      url: PEER_SUMMARY.urls[0]!,
      pairingCode: "test-code",
      access: PEER_SUMMARY.access,
    };

    return Story.make({ name: "permissions-peer-links-guarding", hosts: [target, other] })(
      Commands.servePeerLinks(target, PEER_SUMMARY),
      Commands.connect(target),
      Commands.connect(other),
      Commands.grant(other, [AuthAccessWriteScope]),
      Commands.grant(target, [AuthAccessReadScope]),
      Commands.expectPeerLinks(target, []),

      Commands.peerLink(
        target,
        { action: "link", input: linkInput },
        { denied: AuthAccessWriteScope },
      ),

      Commands.grant(target, [AuthAccessReadScope, AuthAccessWriteScope]),
      Commands.peerLink(
        target,
        { action: "link", input: linkInput },
        { expectLinks: [PEER_SUMMARY] },
      ),

      Commands.grant(target, [AuthAccessReadScope]),
      Commands.peerLink(
        target,
        { action: "unlink", environmentId: PEER_SUMMARY.environmentId },
        { denied: AuthAccessWriteScope, expectLinks: [PEER_SUMMARY] },
      ),

      Commands.grant(target, [AuthAccessReadScope, AuthAccessWriteScope]),
      Commands.peerLink(
        target,
        { action: "unlink", environmentId: PEER_SUMMARY.environmentId },
        { expectLinks: [] },
      ),
    );
  });

  it.effect(
    "rejects direct requestGuarded and runStreamGuarded calls outside RpcPermissionGuard before socket",
    () => {
      const target = Commands.host("target", { label: "Target Host" });

      return Story.make({ name: "permissions-unguarded-rpc-rejection", hosts: [target] })(
        Commands.connect(target),
        Commands.expectUnguardedRejected(target, "unary", WS_METHODS.scheduledTasksDelete, {
          id: ScheduledTaskId.make("task"),
        }),
        Commands.expectUnguardedRejected(target, "stream", WS_METHODS.gitRunStackedAction, {
          actionId: "test-action",
          cwd: "/repo",
          action: "commit",
        }),
      );
    },
  );

  it.effect(
    "single-flights concurrent EnvironmentSessions.authorize calls and invalidates cache on credential rotation",
    () => {
      const target = Commands.host("target-auth-service", { label: "Auth Service Host" });

      const registration = (
        host: {
          readonly environmentId: EnvironmentId;
          readonly httpBaseUrl: string;
          readonly wsBaseUrl: string;
          readonly descriptor: { readonly label: string };
        },
        token: string,
      ) => {
        const connectionId = `bearer:${host.environmentId}`;
        return new BearerConnectionRegistration({
          target: new BearerConnectionTarget({
            environmentId: host.environmentId,
            label: host.descriptor.label,
            connectionId,
          }),
          profile: new BearerConnectionProfile({
            connectionId,
            environmentId: host.environmentId,
            label: host.descriptor.label,
            httpBaseUrl: host.httpBaseUrl,
            wsBaseUrl: host.wsBaseUrl,
          }),
          credential: new BearerConnectionCredential({ token }),
        });
      };

      return Story.make({
        name: "permissions-sessions-single-flight-and-rotation",
        hosts: [target],
      })(
        Story.do("register platform bearer v1 and wait until connected", (state) =>
          Effect.gen(function* () {
            yield* state.platform.setPlatformRegistrations([
              registration(state.host(target), "token-v1"),
            ]);
            yield* state.awaitState(target.environmentId, (s) => s.phase === "connected");
          }),
        ),
        Story.do(
          "coalesce concurrent authorize requests and invalidate cached grants on token replacement",
          (state) =>
            Effect.gen(function* () {
              const host = state.host(target);
              const sessions = Context.get(
                state.runtimeContext(),
                EnvironmentSessions.EnvironmentSessions,
              );
              const started = yield* Deferred.make<void>();
              const release = yield* Deferred.make<void>();
              let sessionFetches = 0;

              host.setHttpHandler("/api/auth/session", ({ headers }) =>
                Effect.gen(function* () {
                  sessionFetches += 1;
                  const auth = headers.get("authorization");
                  if (sessionFetches === 1) {
                    yield* Deferred.succeed(started, undefined);
                    yield* Deferred.await(release);
                  }
                  const scopes = auth === "Bearer token-v2" ? [AuthOrchestrationOperateScope] : [];
                  return Response.json({
                    authenticated: true,
                    auth: host.serverConfig.auth,
                    sessionMethod: "bearer-access-token",
                    role: "owner",
                    scopes,
                  });
                }),
              );

              // Three concurrent authorize calls must coalesce into one /api/auth/session request.
              const pending = yield* Effect.all(
                [
                  Effect.exit(
                    sessions.authorize(target.environmentId, WS_METHODS.scheduledTasksDelete),
                  ),
                  Effect.exit(
                    sessions.authorize(target.environmentId, WS_METHODS.scheduledTasksDelete),
                  ),
                  Effect.exit(
                    sessions.authorize(target.environmentId, WS_METHODS.scheduledTasksDelete),
                  ),
                ],
                { concurrency: "unbounded" },
              ).pipe(Effect.forkChild);
              yield* Deferred.await(started);
              yield* Deferred.succeed(release, undefined);
              const results = yield* Fiber.join(pending);
              expect(results.every(Exit.isFailure)).toBe(true);
              expect(sessionFetches).toBe(1);

              // Replacing the bearer credential on the same connected session must bust the 30s cache.
              const sessionBefore = Option.flatten(
                yield* sessions
                  .transportSession(target.environmentId)
                  .pipe(Stream.filter(Option.isSome), Stream.runHead),
              );
              yield* state.platform.setPlatformRegistrations([registration(host, "token-v2")]);
              yield* sessions.preparedConnection(target.environmentId).pipe(
                Stream.filter((prepared) =>
                  Option.exists(
                    prepared,
                    (conn) =>
                      conn.httpAuthorization?._tag === "Bearer" &&
                      conn.httpAuthorization.token === "token-v2",
                  ),
                ),
                Stream.runHead,
              );
              yield* sessions.authorize(target.environmentId, WS_METHODS.scheduledTasksDelete);
              expect(sessionFetches).toBe(2);
              const supervisorSessionAfter = yield* state
                .registry()
                .run(
                  target.environmentId,
                  EnvironmentSupervisor.EnvironmentSupervisor.pipe(
                    Effect.flatMap((supervisor) => SubscriptionRef.get(supervisor.session)),
                  ),
                );
              const sessionAfter = Option.flatten(
                yield* sessions
                  .transportSession(target.environmentId)
                  .pipe(Stream.filter(Option.isSome), Stream.runHead),
              );
              const generationAfter = yield* Stream.runHead(
                sessions.sessionGeneration(target.environmentId),
              );
              expect(Option.getOrNull(supervisorSessionAfter)).toBe(
                Option.getOrNull(sessionBefore),
              );
              expect(Option.getOrNull(sessionAfter)).toBe(Option.getOrNull(sessionBefore));
              expect(Option.getOrNull(generationAfter)).toBe(1);
            }),
        ),
      );
    },
  );
});
