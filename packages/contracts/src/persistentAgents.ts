import * as Schema from "effect/Schema";
import { PositiveInt, ProjectId, ThreadId, TrimmedNonEmptyString } from "./baseSchemas.ts";
import type { OrchestrationV2AppThread } from "./orchestrationV2.ts";

/** The picker and the server evaluate the same root fields. The server also checks the project. */
export function isPersistentAgentHomeThread(
  thread: Pick<
    OrchestrationV2AppThread,
    | "id"
    | "createdBy"
    | "lineage"
    | "forkedFrom"
    | "archivedAt"
    | "deletedAt"
    | "linkOrigin"
    | "delegatedFrom"
    | "workflowRun"
    | "handoff"
  >,
): boolean {
  return (
    thread.createdBy === "user" &&
    thread.archivedAt === null &&
    thread.deletedAt === null &&
    thread.lineage.rootThreadId === thread.id &&
    thread.lineage.parentThreadId === null &&
    thread.lineage.relationshipToParent === null &&
    !thread.lineage.sideChat &&
    !thread.lineage.workflowStep &&
    thread.forkedFrom === null &&
    thread.linkOrigin == null &&
    thread.delegatedFrom == null &&
    thread.workflowRun == null &&
    (thread.handoff == null || thread.handoff.state === "failed")
  );
}

export const PersistentAgentId = TrimmedNonEmptyString.check(Schema.isMaxLength(80)).pipe(
  Schema.brand("PersistentAgentId"),
);
export type PersistentAgentId = typeof PersistentAgentId.Type;

const fields = {
  projectId: ProjectId,
  homeThreadId: ThreadId,
  name: TrimmedNonEmptyString.check(Schema.isMaxLength(80)),
  allowDelegation: Schema.Boolean,
};
const content = {
  instructions: Schema.String.check(Schema.isMaxLength(4000)),
  memory: Schema.String.check(Schema.isMaxLength(4000)),
};
const identity = { id: PersistentAgentId, revision: PositiveInt };

export const PersistentAgentSummary = Schema.Struct({ ...fields, ...identity });
export type PersistentAgentSummary = typeof PersistentAgentSummary.Type;
export const PersistentAgent = Schema.Struct({ ...PersistentAgentSummary.fields, ...content });
export type PersistentAgent = typeof PersistentAgent.Type;

export const PersistentAgentListInput = Schema.Struct({ projectId: ProjectId });
export type PersistentAgentListInput = typeof PersistentAgentListInput.Type;
export const PersistentAgentReadInput = Schema.Struct({
  projectId: ProjectId,
  id: PersistentAgentId,
});
export type PersistentAgentReadInput = typeof PersistentAgentReadInput.Type;
export const PersistentAgentSaveInput = Schema.Struct({
  ...fields,
  ...content,
  existing: Schema.NullOr(Schema.Struct(identity)),
});
export type PersistentAgentSaveInput = typeof PersistentAgentSaveInput.Type;
export const PersistentAgentDeleteInput = Schema.Struct({ projectId: ProjectId, ...identity });
export type PersistentAgentDeleteInput = typeof PersistentAgentDeleteInput.Type;

export class PersistentAgentError extends Schema.TaggedError<PersistentAgentError>()(
  "PersistentAgentError",
  { message: Schema.String },
) {}
