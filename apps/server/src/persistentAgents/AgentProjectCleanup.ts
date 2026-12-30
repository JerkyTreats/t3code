import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";

import * as ProjectStore from "../orchestration-v2/ProjectStore.ts";
import * as ProjectService from "../project/ProjectService.ts";
import * as AgentCatalog from "./AgentCatalog.ts";

const warn = (error: { readonly _tag: string }) =>
  Effect.logWarning("Could not clean up persistent agents for deleted projects.", {
    reason: error._tag,
  });

export const layer = Layer.effectDiscard(
  Effect.gen(function* () {
    const catalog = yield* AgentCatalog.AgentCatalog;
    const projects = yield* ProjectStore.ProjectStoreV2;
    // Subscribe before the startup sweep so a concurrent deletion cannot fall between them.
    const deletions = yield* (yield* ProjectService.ProjectService).subscribeDeletions;
    yield* Effect.gen(function* () {
      const projectIds = yield* catalog.listProjectIds;
      if (projectIds.length === 0) return;
      const rows = yield* projects.list({ projectIds, includeDeleted: true });
      for (const row of rows) {
        if (row.deletedAt !== null)
          yield* catalog.removeProject(row.projectId).pipe(Effect.catch(warn));
      }
    }).pipe(Effect.catch(warn));
    yield* Effect.forkScoped(
      Stream.runForEach(deletions, (id) => catalog.removeProject(id).pipe(Effect.catch(warn))),
    );
  }),
);
