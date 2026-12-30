import type { ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import {
  isPersistentAgentHomeThread,
  type PersistentAgent,
  PersistentAgentError,
  type PersistentAgentId,
  type PersistentAgentReadInput,
  type PersistentAgentSaveInput,
} from "@t3tools/contracts/persistentAgents";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";

import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import * as ProjectStore from "../orchestration-v2/ProjectStore.ts";
import * as ManagedProjectFolders from "../project/ManagedProjectFolders.ts";
import * as AgentCatalog from "./AgentCatalog.ts";

export class PersistentAgents extends Context.Service<
  PersistentAgents,
  {
    readonly list: AgentCatalog.AgentCatalog["Service"]["list"];
    readonly read: AgentCatalog.AgentCatalog["Service"]["read"];
    readonly save: (
      input: PersistentAgentSaveInput,
    ) => Effect.Effect<PersistentAgent, PersistentAgentError>;
    readonly remove: AgentCatalog.AgentCatalog["Service"]["remove"];
    readonly resolveDelegation: (
      input: PersistentAgentReadInput,
    ) => Effect.Effect<ModelSelection, PersistentAgentError>;
    readonly discover: (
      projectId: ProjectId,
    ) => Effect.Effect<
      ReadonlyArray<{ readonly id: PersistentAgentId; readonly name: string }>,
      PersistentAgentError
    >;
  }
>()("t3/persistentAgents/PersistentAgents") {}

const invalidHome = () =>
  new PersistentAgentError({
    message: "Choose an active, user-created root thread in this project as the agent's home.",
  });

const logReadFailure = (
  error: ProjectStore.ProjectStoreV2Error | ProjectionStore.ProjectionStoreV2Error,
) =>
  error._tag === "ProjectionStoreThreadNotFoundError"
    ? Effect.void
    : Effect.logWarning("Could not validate a persistent agent home.", { reason: error._tag });

export const layer = Layer.effect(
  PersistentAgents,
  Effect.gen(function* () {
    const catalog = yield* AgentCatalog.AgentCatalog;
    const projects = yield* ProjectStore.ProjectStoreV2;
    const projections = yield* ProjectionStore.ProjectionStoreV2;
    const folders = yield* ManagedProjectFolders.ManagedProjectFolders;

    const getProject = Effect.fn("PersistentAgents.getProject")(function* (projectId: ProjectId) {
      const project = yield* projects
        .get(projectId)
        .pipe(Effect.tapError(logReadFailure), Effect.mapError(invalidHome));
      if (Option.isNone(project) || project.value.deletedAt !== null) return yield* invalidHome();
      return project.value;
    });

    const home = Effect.fn("PersistentAgents.home")(function* (
      project: ProjectStore.ProjectRow,
      threadId: ThreadId,
    ) {
      if (project.archivedAt !== null || (yield* folders.isScratchProject(project.projectId))) {
        return yield* invalidHome();
      }
      const { thread } = yield* projections
        .getThreadRecords(threadId, [])
        .pipe(Effect.tapError(logReadFailure), Effect.mapError(invalidHome));
      if (
        thread.projectId !== project.projectId ||
        !isPersistentAgentHomeThread(thread) ||
        thread.launchedFrom != null ||
        thread.persistentAgentId != null
      ) {
        return yield* invalidHome();
      }
      return thread;
    });

    const validateSave = Effect.fn("PersistentAgents.validateSave")(function* (
      input: PersistentAgentSaveInput,
      previous: PersistentAgent | undefined,
    ) {
      const project = yield* getProject(input.projectId);
      // A missing home must still allow the user to clear memory or disable delegation.
      if (
        !previous ||
        previous.homeThreadId !== input.homeThreadId ||
        (input.allowDelegation && !previous.allowDelegation)
      ) {
        yield* home(project, input.homeThreadId);
      }
    });

    const save = Effect.fn("PersistentAgents.save")((input: PersistentAgentSaveInput) =>
      catalog.save(input, (previous) => validateSave(input, previous)),
    );

    const resolveDelegation = Effect.fn("PersistentAgents.resolveDelegation")(function* (
      input: PersistentAgentReadInput,
    ) {
      const agent = yield* catalog.read(input);
      if (!agent.allowDelegation) {
        return yield* new PersistentAgentError({
          message: "Delegation is disabled for this agent.",
        });
      }
      const thread = yield* home(yield* getProject(input.projectId), agent.homeThreadId);
      if ((yield* catalog.read(input)).revision !== agent.revision) {
        return yield* new PersistentAgentError({
          message: "Agent changed while resolving delegation. Try again.",
        });
      }
      return thread.modelSelection;
    });

    const discover = Effect.fn("PersistentAgents.discover")(function* (projectId: ProjectId) {
      const agents = yield* catalog.list({ projectId });
      return agents.filter((agent) => agent.allowDelegation).map(({ id, name }) => ({ id, name }));
    });

    return {
      list: catalog.list,
      read: catalog.read,
      save,
      remove: catalog.remove,
      resolveDelegation,
      discover,
    } satisfies PersistentAgents["Service"];
  }),
);
