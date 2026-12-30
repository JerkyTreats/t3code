// oxlint-disable effecttsgo/node-builtin-import -- The catalog assigns independent IDs to profiles.
import * as NodeCrypto from "node:crypto";
import type { ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { OrchestrationV2AppThread } from "@t3tools/contracts/orchestrationV2";
import {
  PersistentAgent,
  type PersistentAgentDeleteInput,
  PersistentAgentError,
  PersistentAgentId,
  type PersistentAgentListInput,
  type PersistentAgentReadInput,
  type PersistentAgentSaveInput,
  type PersistentAgentSummary,
} from "@t3tools/contracts/persistentAgents";
import { writeFileStringAtomically } from "@t3tools/shared/atomicWrite";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";

import * as ServerConfig from "../config.ts";
import { renderAgentContext } from "./agentContext.ts";

type AgentThread = Pick<OrchestrationV2AppThread, "id" | "projectId" | "persistentAgentId">;
type ValidateSave = (
  previous: PersistentAgent | undefined,
) => Effect.Effect<void, PersistentAgentError>;

export class AgentCatalog extends Context.Service<
  AgentCatalog,
  {
    readonly list: (
      input: PersistentAgentListInput,
    ) => Effect.Effect<ReadonlyArray<PersistentAgentSummary>, PersistentAgentError>;
    readonly read: (
      input: PersistentAgentReadInput,
    ) => Effect.Effect<PersistentAgent, PersistentAgentError>;
    readonly save: (
      input: PersistentAgentSaveInput,
      validate?: ValidateSave,
    ) => Effect.Effect<PersistentAgent, PersistentAgentError>;
    readonly remove: (
      input: PersistentAgentDeleteInput,
    ) => Effect.Effect<void, PersistentAgentError>;
    readonly listProjectIds: Effect.Effect<ReadonlyArray<ProjectId>, PersistentAgentError>;
    readonly removeProject: (projectId: ProjectId) => Effect.Effect<void, PersistentAgentError>;
    readonly forThread: (
      thread: AgentThread,
    ) => Effect.Effect<PersistentAgent | undefined, PersistentAgentError>;
  }
>()("t3/persistentAgents/AgentCatalog") {}

const maxCatalogBytes = 1024 * 1024;
const document = Schema.fromJsonString(
  Schema.Struct({ version: Schema.Literal(1), agents: Schema.Array(PersistentAgent) }),
);
const decode = Schema.decodeUnknownEffect(document);
const encode = Schema.encodeEffect(document);
const unavailable = () =>
  new PersistentAgentError({
    message:
      "The persistent agent catalog could not be loaded. Check the catalog and restart the server.",
  });
const conflict = () =>
  new PersistentAgentError({
    message: "The agent has changed. Reload it before saving or deleting.",
  });

const nameKey = (agent: PersistentAgent) =>
  JSON.stringify([agent.projectId, agent.name.normalize().toLowerCase()]);

const index = Effect.fnUntraced(function* (agents: ReadonlyArray<PersistentAgent>) {
  const byId = new Map<PersistentAgentId, PersistentAgent>();
  const byProject = new Map<ProjectId, Map<ThreadId, PersistentAgent>>();
  const names = new Set<string>();
  for (const agent of agents) {
    if (byId.has(agent.id)) return yield* conflict();
    let homes = byProject.get(agent.projectId);
    if (!homes) {
      homes = new Map();
      byProject.set(agent.projectId, homes);
    }
    if (homes.has(agent.homeThreadId)) {
      return yield* new PersistentAgentError({
        message: "This thread already belongs to an agent.",
      });
    }
    const name = nameKey(agent);
    if (names.has(name)) {
      return yield* new PersistentAgentError({
        message: "Choose a unique agent name in this project.",
      });
    }
    if (Buffer.byteLength(renderAgentContext(agent)) > 4000) {
      return yield* new PersistentAgentError({
        message:
          "Agent context exceeds 4000 UTF-8 bytes. Shorten the name, instructions or memory.",
      });
    }
    names.add(name);
    byId.set(agent.id, agent);
    homes.set(agent.homeThreadId, agent);
  }
  return { byId, byProject };
});

export const layer = Layer.effect(
  AgentCatalog,
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const config = yield* ServerConfig.ServerConfig;
    const file = path.join(config.stateDir, "persistent-agents.json");
    const writes = yield* Semaphore.make(1);
    const load = Effect.gen(function* () {
      const info = yield* fs
        .stat(file)
        .pipe(Effect.catchReason("PlatformError", "NotFound", () => Effect.succeed(null)));
      if (!info) return yield* index([]);
      if (Number(info.size) > maxCatalogBytes) return yield* unavailable();
      const { agents } = yield* decode(yield* fs.readFileString(file));
      return yield* index(agents);
    });
    let snapshot = yield* load.pipe(
      Effect.catch((error) =>
        Effect.as(Effect.logError(unavailable().message, { reason: error._tag }), undefined),
      ),
    );
    const current = Effect.suspend(() =>
      snapshot ? Effect.succeed(snapshot) : Effect.fail(unavailable()),
    );

    const persist = Effect.fn("AgentCatalog.persist")(function* (
      agents: ReadonlyArray<PersistentAgent>,
    ) {
      const next = yield* index(agents);
      // Schema issues can quote the profile and filesystem errors can include private paths.
      const encoded = yield* encode({ version: 1, agents }).pipe(
        Effect.tapError((error) =>
          Effect.logError("Could not encode persistent agents.", { reason: error.issue._tag }),
        ),
        Effect.mapError(
          () => new PersistentAgentError({ message: "Invalid persistent agent data." }),
        ),
      );
      if (Buffer.byteLength(encoded) > maxCatalogBytes) {
        return yield* new PersistentAgentError({
          message: "The persistent agent catalog exceeds 1 MiB.",
        });
      }
      // Keep publication in the same uninterruptible section as the atomic replacement.
      yield* writeFileStringAtomically({ filePath: file, contents: encoded }).pipe(
        Effect.provideService(FileSystem.FileSystem, fs),
        Effect.provideService(Path.Path, path),
        Effect.tapError((error) =>
          Effect.logError("Could not write persistent agents.", { reason: error.reason._tag }),
        ),
        Effect.mapError(
          () =>
            new PersistentAgentError({ message: "Could not save the persistent agent catalog." }),
        ),
        Effect.andThen(
          Effect.sync(() => {
            snapshot = next;
          }),
        ),
        Effect.uninterruptible,
      );
    });

    const list = Effect.fn("AgentCatalog.list")(function* ({
      projectId,
    }: PersistentAgentListInput) {
      const summaries: PersistentAgentSummary[] = [];
      for (const agent of (yield* current).byProject.get(projectId)?.values() ?? []) {
        const { id, name, revision, homeThreadId, allowDelegation } = agent;
        summaries.push({ id, name, revision, projectId, homeThreadId, allowDelegation });
      }
      return summaries;
    });
    const read = Effect.fn("AgentCatalog.read")(function* ({
      projectId,
      id,
    }: PersistentAgentReadInput) {
      const agent = (yield* current).byId.get(id);
      if (agent?.projectId !== projectId) {
        return yield* new PersistentAgentError({ message: "Agent not found in this project." });
      }
      return agent;
    });
    const save = Effect.fn("AgentCatalog.save")(function* (
      { existing, ...fields }: PersistentAgentSaveInput,
      validate?: ValidateSave,
    ) {
      const previous = existing
        ? yield* read({ projectId: fields.projectId, id: existing.id })
        : undefined;
      if (existing && previous?.revision !== existing.revision) return yield* conflict();
      // Project deletion takes the same permit. A queued save must recheck that its project exists.
      if (validate) yield* validate(previous);
      const agents = new Map((yield* current).byId);
      const agent = {
        ...fields,
        id: existing?.id ?? PersistentAgentId.make(NodeCrypto.randomUUID()),
        revision: (existing?.revision ?? 0) + 1,
      };
      agents.set(agent.id, agent);
      yield* persist([...agents.values()]);
      return agent;
    }, writes.withPermits(1));
    const remove = Effect.fn("AgentCatalog.remove")(function* (input: PersistentAgentDeleteInput) {
      const agent = yield* read(input);
      if (agent.revision !== input.revision) return yield* conflict();
      const agents = new Map((yield* current).byId);
      agents.delete(agent.id);
      yield* persist([...agents.values()]);
    }, writes.withPermits(1));

    const listProjectIds = Effect.map(current, ({ byProject }) => [...byProject.keys()]);
    const removeProject = Effect.fn("AgentCatalog.removeProject")(function* (projectId: ProjectId) {
      const { byProject, byId } = yield* current;
      if (!byProject.has(projectId)) return;
      yield* persist([...byId.values()].filter((agent) => agent.projectId !== projectId));
    }, writes.withPermits(1));

    const forThread = Effect.fnUntraced(function* (thread: AgentThread) {
      // A damaged catalog must not stop unrelated threads. Explicit child bindings fail closed.
      if (thread.persistentAgentId === undefined) {
        return snapshot?.byProject.get(thread.projectId)?.get(thread.id);
      }
      const agent = (yield* current).byId.get(thread.persistentAgentId);
      if (agent && agent.projectId !== thread.projectId) {
        return yield* new PersistentAgentError({
          message: "Agent belongs to a different project.",
        });
      }
      return agent?.allowDelegation ? agent : undefined;
    });

    return {
      list,
      read,
      save,
      remove,
      listProjectIds,
      removeProject,
      forThread,
    } satisfies AgentCatalog["Service"];
  }),
);
