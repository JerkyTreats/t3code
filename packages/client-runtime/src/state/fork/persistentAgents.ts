import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ScopedProjectRef } from "@t3tools/contracts/environment";
import {
  isPersistentAgentHomeThread,
  type PersistentAgent,
  type PersistentAgentId,
  type PersistentAgentSaveInput,
  type PersistentAgentSummary,
} from "@t3tools/contracts/persistentAgents";
import { WS_METHODS } from "@t3tools/contracts/rpc";
import type * as Cause from "effect/Cause";
import * as Atom from "effect/reactivity/Atom";
import type * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { mSource, msg, type M } from "gt-i18n";

import type { EnvironmentRegistry } from "../../connection/registry.ts";
import type { EnvironmentThreadShell } from "../models.ts";
import {
  type AtomCommand,
  atomCommandFailureMessage,
  createEnvironmentRpcCommand,
  runAtomCommand,
} from "../runtime.ts";
import { createEnvironmentSessionAtoms, sessionDeniesScope } from "../session.ts";

export interface PersistentAgentDraft extends Omit<
  PersistentAgentSaveInput,
  "projectId" | "homeThreadId" | "existing"
> {
  readonly existing: PersistentAgent | null;
  readonly homeThreadId: ThreadId | null;
}

/** An unavailable home still permits editing its profile or turning off delegation. */
export function canSavePersistentAgent(draft: PersistentAgentDraft, homeAvailable: boolean) {
  if (!draft.name.trim() || !draft.homeThreadId) return false;
  return (
    homeAvailable ||
    (draft.existing?.homeThreadId === draft.homeThreadId &&
      (!draft.allowDelegation || draft.existing.allowDelegation))
  );
}

export interface PersistentAgentEditorState {
  readonly items: ReadonlyArray<PersistentAgentSummary>;
  readonly draft: PersistentAgentDraft | null;
  readonly busy: boolean;
  readonly loaded: boolean;
  readonly error: string | null;
}

export function isPersistentAgentHome(thread: EnvironmentThreadShell, scope: ScopedProjectRef) {
  return (
    thread.environmentId === scope.environmentId &&
    thread.projectId === scope.projectId &&
    isPersistentAgentHomeThread(thread.source)
  );
}

export function createPersistentAgentCommands<R, E>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry | R, E>,
  isUnknownRequestTag: (cause: Cause.Cause<unknown>) => boolean,
) {
  const list = createEnvironmentRpcCommand(runtime, {
    label: "environment-data:persistent-agent:list",
    tag: WS_METHODS.persistentAgentList,
  });
  const read = createEnvironmentRpcCommand(runtime, {
    label: "environment-data:persistent-agent:read",
    tag: WS_METHODS.persistentAgentRead,
  });
  const save = createEnvironmentRpcCommand(runtime, {
    label: "environment-data:persistent-agent:save",
    tag: WS_METHODS.persistentAgentSave,
  });
  const remove = createEnvironmentRpcCommand(runtime, {
    label: "environment-data:persistent-agent:delete",
    tag: WS_METHODS.persistentAgentDelete,
  });
  const sessions = createEnvironmentSessionAtoms(runtime);
  const scopes = list.requiredScopes();
  const deniedAtom = Atom.family((environmentId: EnvironmentId | null) =>
    Atom.make((get) => {
      if (environmentId === null) return false;
      const session = get(sessions.sessionStateAtom(environmentId));
      return scopes.some((scope) => sessionDeniesScope(session, scope));
    }),
  );

  /** Each open editor owns its draft and pending replies, including across project switches. */
  function editor(
    registry: AtomRegistry.AtomRegistry,
    { environmentId, projectId }: ScopedProjectRef,
    resolve: M = mSource,
  ) {
    const stateAtom = Atom.make<PersistentAgentEditorState>({
      items: [],
      draft: null,
      busy: false,
      loaded: false,
      error: null,
    }).pipe(Atom.setIdleTTL(0));

    const changeDraft = (draft: PersistentAgentDraft | null) => {
      const state = registry.get(stateAtom);
      if (!state.busy) registry.set(stateAtom, { ...state, draft, error: null });
    };

    async function run<Input, A, Err>(
      command: AtomCommand<
        { readonly environmentId: EnvironmentId; readonly input: Input },
        A,
        Err
      >,
      input: NoInfer<Input>,
      apply: (value: A, state: PersistentAgentEditorState) => Partial<PersistentAgentEditorState>,
    ) {
      const state = registry.get(stateAtom);
      if (state.busy) return;
      registry.set(stateAtom, { ...state, busy: true, error: null });
      const result = await runAtomCommand(
        registry,
        command,
        { environmentId, input },
        { reportFailure: false },
      );
      if (result._tag === "Failure") {
        const error = isUnknownRequestTag(result.cause)
          ? resolve(msg("Update T3 Code on this environment to manage agents."))
          : atomCommandFailureMessage(result, resolve);
        registry.set(stateAtom, { ...state, error });
        return;
      }
      registry.set(stateAtom, { ...state, error: null, ...apply(result.value, state) });
    }

    return {
      stateAtom,
      refresh: () => run(list, { projectId }, (items) => ({ items, loaded: true })),
      create: (homeThreadId: ThreadId | null) =>
        changeDraft({
          existing: null,
          homeThreadId,
          name: "",
          instructions: "",
          memory: "",
          allowDelegation: false,
        }),
      edit: (id: PersistentAgentId) =>
        run(read, { projectId, id }, (agent) => ({
          draft: {
            existing: agent,
            homeThreadId: agent.homeThreadId,
            name: agent.name,
            instructions: agent.instructions,
            memory: agent.memory,
            allowDelegation: agent.allowDelegation,
          },
        })),
      update: (patch: Partial<Omit<PersistentAgentDraft, "existing">>) => {
        const { draft } = registry.get(stateAtom);
        if (draft) changeDraft({ ...draft, ...patch, existing: draft.existing });
      },
      cancel: () => changeDraft(null),
      save: async () => {
        const { draft } = registry.get(stateAtom);
        if (!draft || !draft.homeThreadId || !draft.name.trim()) return;
        await run(
          save,
          {
            ...draft,
            projectId,
            homeThreadId: draft.homeThreadId,
            name: draft.name.trim(),
            existing: draft.existing && {
              id: draft.existing.id,
              revision: draft.existing.revision,
            },
          },
          ({ id, revision, homeThreadId, name, allowDelegation }, { items }) => {
            const summary = { id, revision, projectId, homeThreadId, name, allowDelegation };
            return {
              draft: null,
              items: items.some((item) => item.id === id)
                ? items.map((item) => (item.id === id ? summary : item))
                : [...items, summary],
            };
          },
        );
      },
      remove: ({ id, revision }: NonNullable<PersistentAgentSaveInput["existing"]>) =>
        run(remove, { projectId, id, revision }, (_, { items }) => ({
          items: items.filter((item) => item.id !== id),
          draft: null,
        })),
    };
  }

  return { list, read, save, remove, deniedAtom, editor };
}
