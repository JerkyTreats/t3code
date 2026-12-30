import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import { CommandId, EventId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { OrchestrationV2AppThread } from "@t3tools/contracts/orchestrationV2";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";

import { makeThread } from "../../testkit/PersistenceFixtures.ts";
import * as ServerConfig from "../config.ts";
import * as GitWorkflow from "../git/GitWorkflowService.ts";
import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import * as ProjectStore from "../orchestration-v2/ProjectStore.ts";
import * as RuntimeLayer from "../orchestration-v2/runtimeLayer.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as ManagedProjectFolders from "../project/ManagedProjectFolders.ts";
import * as ProjectEnrichmentService from "../project/ProjectEnrichmentService.ts";
import * as ProjectFaviconResolver from "../project/ProjectFaviconResolver.ts";
import * as ProjectService from "../project/ProjectService.ts";
import * as RepositoryIdentityResolver from "../project/RepositoryIdentityResolver.ts";
import * as T3ProjectFileLoader from "../project/T3ProjectFileLoader.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as GitVcsDriver from "../vcs/GitVcsDriver.ts";
import * as VcsDriverRegistry from "../vcs/VcsDriverRegistry.ts";
import * as VcsProcess from "../vcs/VcsProcess.ts";
import * as WorkspacePaths from "../workspace/WorkspacePaths.ts";
import * as AgentCatalog from "./AgentCatalog.ts";
import * as AgentProjectCleanup from "./AgentProjectCleanup.ts";
import * as PersistentAgents from "./PersistentAgents.ts";

const projectId = ProjectId.make("agent-project");
const homeThreadId = ThreadId.make("home");
const now = DateTime.makeUnsafe("2026-01-01T00:00:00.000Z");
const input = {
  projectId,
  homeThreadId,
  name: "Engineering",
  instructions: "Review designs.",
  memory: "Focus on the public API.",
  allowDelegation: false,
  existing: null,
};

const layer = PersistentAgents.layer.pipe(
  Layer.provideMerge(
    Layer.mergeAll(
      AgentCatalog.layer,
      ManagedProjectFolders.layer,
      ProjectStore.layer,
      ProjectionStore.layer,
    ),
  ),
  Layer.provideMerge(RuntimeLayer.layerProjectService),
  Layer.provideMerge(ProjectEnrichmentService.layer),
  Layer.provideMerge(Layer.merge(RepositoryIdentityResolver.layer, ProjectFaviconResolver.layer)),
  Layer.provideMerge(Layer.merge(WorkspacePaths.layer, T3ProjectFileLoader.layer)),
  Layer.provideMerge(GitWorkflow.layerGitOnly),
  Layer.provideMerge(Layer.merge(GitVcsDriver.layer, VcsDriverRegistry.layer)),
  Layer.provideMerge(VcsProcess.layer),
  Layer.provideMerge(SqlitePersistence.layerMemory),
  Layer.provideMerge(ServerSettings.layerTest()),
  Layer.provideMerge(ServerConfig.layerTest(process.cwd(), { prefix: "t3-persistent-agents-" })),
  Layer.provideMerge(Layer.merge(NodeServices.layer, NodeCrypto.layer)),
);

const createProject = Effect.fnUntraced(function* (id: ProjectId) {
  const projects = yield* ProjectService.ProjectService;
  const path = yield* Path.Path;
  const config = yield* ServerConfig.ServerConfig;
  return yield* projects.create({
    projectId: id,
    commandId: CommandId.make(`create-${id}`),
    title: "Project",
    workspaceRoot: path.join(config.baseDir, id),
    createWorkspaceRootIfMissing: true,
  });
});

const deleteProject = Effect.fnUntraced(function* (id: ProjectId) {
  const projects = yield* ProjectService.ProjectService;
  yield* projects.delete({ commandId: CommandId.make(`delete-${id}`), projectId: id });
});

const putThread = Effect.fnUntraced(function* (thread: OrchestrationV2AppThread) {
  const store = yield* ProjectionStore.ProjectionStoreV2;
  yield* store.apply({
    id: EventId.make(`event-${thread.id}`),
    type: "thread.created",
    threadId: thread.id,
    occurredAt: now,
    payload: thread,
  });
});

it.effect(
  "checks the current model and permits revocation and memory clearing after losing the home",
  () =>
    Effect.gen(function* () {
      const service = yield* PersistentAgents.PersistentAgents;
      yield* createProject(projectId);
      const thread = makeThread(homeThreadId, now, { projectId });
      yield* putThread(thread);
      const profile = yield* service.save(input);
      assert.deepStrictEqual(yield* service.discover(projectId), []);
      yield* Effect.flip(service.resolveDelegation(profile));
      const enabled = yield* service.save({ ...input, existing: profile, allowDelegation: true });
      assert.deepStrictEqual(yield* service.discover(projectId), [
        { id: profile.id, name: profile.name },
      ]);
      const changed = { ...thread.modelSelection, model: "different-model" };
      yield* putThread({ ...thread, modelSelection: changed });
      assert.deepStrictEqual(yield* service.resolveDelegation(enabled), changed);
      yield* putThread({ ...thread, archivedAt: now });
      yield* Effect.flip(service.resolveDelegation(enabled));
      yield* putThread({ ...thread, deletedAt: now });
      yield* Effect.flip(service.resolveDelegation(enabled));
      const disabled = yield* service.save({ ...input, existing: enabled, memory: "" });
      assert.strictEqual((yield* service.read(enabled)).memory, "");
      assert.deepStrictEqual(yield* service.discover(projectId), []);
      yield* Effect.flip(service.save({ ...input, existing: disabled, allowDelegation: true }));
      yield* Effect.flip(
        service.save({ ...input, existing: disabled, homeThreadId: ThreadId.make("absent") }),
      );
      const replacement = makeThread(ThreadId.make("replacement"), now, { projectId });
      yield* putThread(replacement);
      const relinked = yield* service.save({
        ...input,
        existing: disabled,
        allowDelegation: true,
        homeThreadId: replacement.id,
      });
      assert.deepStrictEqual(
        yield* service.resolveDelegation(relinked),
        replacement.modelSelection,
      );
      yield* putThread({ ...replacement, projectId: ProjectId.make("other-project") });
      yield* Effect.flip(service.resolveDelegation(relinked));
      yield* service.remove(relinked);
      assert.deepStrictEqual(yield* service.discover(projectId), []);
    }).pipe(Effect.provide(layer)),
);

it.effect("project cleanup waits for an in-flight save and prevents later recreation", () =>
  Effect.gen(function* () {
    const service = yield* PersistentAgents.PersistentAgents;
    const catalog = yield* AgentCatalog.AgentCatalog;
    yield* createProject(projectId);
    const reading = yield* Deferred.make<void>();
    const release = yield* Deferred.make<void>();
    const saving = yield* catalog
      .save(input, () =>
        Deferred.succeed(reading, undefined).pipe(Effect.andThen(Deferred.await(release))),
      )
      .pipe(Effect.forkChild({ startImmediately: true }));
    yield* Deferred.await(reading);
    yield* deleteProject(projectId);
    const cleanup = yield* catalog
      .removeProject(projectId)
      .pipe(Effect.forkChild({ startImmediately: true }));
    yield* Deferred.succeed(release, undefined);
    yield* Fiber.join(saving);
    yield* Fiber.join(cleanup);
    yield* putThread(makeThread(homeThreadId, now, { projectId }));
    yield* Effect.flip(service.save(input));
    assert.deepStrictEqual(yield* catalog.listProjectIds, []);
  }).pipe(Effect.provide(layer)),
);

it.effect(
  "startup removes confirmed tombstones and a committed project deletion detaches its profiles",
  () =>
    Effect.gen(function* () {
      const catalog = yield* AgentCatalog.AgentCatalog;
      const tombstone = ProjectId.make("deleted");
      const unknown = ProjectId.make("unknown");
      yield* createProject(tombstone);
      yield* createProject(projectId);
      yield* catalog.save({ ...input, projectId: tombstone });
      yield* catalog.save({ ...input, projectId: unknown });
      yield* catalog.save(input);
      yield* deleteProject(tombstone);
      const removed = yield* Deferred.make<void>();
      yield* Layer.build(AgentProjectCleanup.layer).pipe(
        Effect.provideService(AgentCatalog.AgentCatalog, {
          ...catalog,
          removeProject: (id) =>
            catalog
              .removeProject(id)
              .pipe(
                Effect.tap(() =>
                  id === projectId ? Deferred.succeed(removed, undefined) : Effect.succeed(false),
                ),
              ),
        }),
      );
      assert.deepStrictEqual(yield* catalog.listProjectIds, [unknown, projectId]);
      yield* deleteProject(projectId);
      yield* Deferred.await(removed);
      assert.deepStrictEqual(yield* catalog.listProjectIds, [unknown]);
    }).pipe(Effect.provide(layer)),
);

it.effect("rejects ineligible homes before reserving the name or thread", () =>
  Effect.gen(function* () {
    const service = yield* PersistentAgents.PersistentAgents;
    const projects = yield* ProjectService.ProjectService;
    const folders = yield* ManagedProjectFolders.ManagedProjectFolders;
    const scratch = yield* folders.ensureScratchProject;
    const scratchThread = makeThread(ThreadId.make("scratch-home"), now, {
      projectId: scratch.projectId,
    });
    yield* putThread(scratchThread);
    yield* Effect.flip(
      service.save({ ...input, projectId: scratch.projectId, homeThreadId: scratchThread.id }),
    );
    yield* createProject(projectId);
    yield* putThread(makeThread(homeThreadId, now, { projectId }));
    yield* projects.update({ commandId: CommandId.make("archive"), projectId, archived: true });
    yield* Effect.flip(service.save(input));
    yield* projects.update({ commandId: CommandId.make("restore"), projectId, archived: false });
    const parentThreadId = ThreadId.make("parent");
    const invalidHomes: Partial<OrchestrationV2AppThread>[] = [
      { projectId: ProjectId.make("other-project") },
      { archivedAt: now },
      { deletedAt: now },
      { createdBy: "agent" },
      { launchedFrom: { threadId: parentThreadId } },
      { linkOrigin: { sessionId: "linked", label: "Linked", adopted: true } },
      {
        creationSource: "provider",
        lineage: { parentThreadId, rootThreadId: parentThreadId, relationshipToParent: "subagent" },
      },
      { lineage: { parentThreadId, rootThreadId: parentThreadId, relationshipToParent: "fork" } },
    ];
    for (const overrides of invalidHomes) {
      yield* putThread(makeThread(homeThreadId, now, { projectId, ...overrides }));
      yield* Effect.flip(service.save(input));
    }
    yield* putThread(makeThread(homeThreadId, now, { projectId }));
    const saved = yield* service.save(input);
    assert.deepStrictEqual(yield* service.read(saved), saved);
  }).pipe(Effect.provide(layer)),
);
