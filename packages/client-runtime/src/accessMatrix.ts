import {
  AuthAccessReadScope,
  AuthAccessWriteScope,
  type AuthEnvironmentScope,
  type AuthSessionState,
  sessionGrantsScope,
} from "@t3tools/contracts/auth";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { resolveEnvironmentMachineKind } from "@t3tools/contracts/server";
import { AUTH_SCOPE_OPTIONS } from "@t3tools/shared/authScopeOptions";
import * as Cause from "effect/Cause";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";

import type { EnvironmentPresentation } from "./connection/presentation.ts";
import { managedCapabilityDenial } from "./contractLabels.ts";
import type { MatrixEnvironment } from "./environmentMatrix.ts";

// Fork F17: embedded access client inventory, revocation, and pairing-link matrices are absent.
// Only environment session/capability state needed by non-admin settings remains here.

export interface AccessEnvironment extends MatrixEnvironment {
  /** "denied": this client may not read access settings. "pending" also while offline. */
  readonly read: "ready" | "pending" | "failed" | "denied";
  readonly failure: { readonly error: unknown } | null;
  readonly retrying: boolean;
  readonly canWrite: boolean;
  readonly canCreateLink: boolean;
  /** The host's setting, undefined on older servers. */
  readonly approvalRequired: boolean | undefined;
  /** What this client's own session may do there, null until the environment has said. */
  readonly scopes: ReadonlyArray<AuthEnvironmentScope> | null;
}

/** Enabled environments and their current session capabilities for access-adjacent settings. */
export function createAccessEnvironmentsAtom(input: {
  readonly presentationsAtom: Atom.Atom<ReadonlyMap<EnvironmentId, EnvironmentPresentation>>;
  readonly sessionStateAtom: (
    environmentId: EnvironmentId,
  ) => Atom.Atom<AsyncResult.AsyncResult<AuthSessionState, unknown>>;
}): Atom.Atom<ReadonlyArray<AccessEnvironment>> {
  const environmentAtom = Atom.family((environmentId: EnvironmentId) =>
    Atom.make((get): AccessEnvironment | null => {
      const presentation = get(input.presentationsAtom).get(environmentId);
      if (presentation === undefined || !presentation.entry.enabled) return null;
      const online = presentation.connection.phase === "connected";
      const config = presentation.serverConfig;
      const sessionResult = online ? get(input.sessionStateAtom(environmentId)) : null;
      const session =
        sessionResult === null || sessionResult._tag === "Failure"
          ? null
          : AsyncResult.getOrElse(sessionResult, () => null);
      const canRead = session !== null && sessionGrantsScope(session, AuthAccessReadScope);
      const canWrite = session !== null && sessionGrantsScope(session, AuthAccessWriteScope);
      const failed = sessionResult?._tag === "Failure" ? sessionResult : null;
      return {
        environmentId,
        label: presentation.entry.target.label,
        machine: resolveEnvironmentMachineKind(config),
        online,
        read:
          failed !== null
            ? "failed"
            : session !== null
              ? canRead
                ? "ready"
                : "denied"
              : "pending",
        failure: failed === null ? null : { error: Cause.squash(failed.cause) },
        retrying: failed?.waiting ?? false,
        canWrite,
        canCreateLink:
          canWrite && managedCapabilityDenial(config?.managedPolicy, "remoteClients") === undefined,
        approvalRequired: config?.settings.requireConnectDeviceApproval,
        scopes:
          session === null
            ? null
            : AUTH_SCOPE_OPTIONS.flatMap(({ scope }) =>
                sessionGrantsScope(session, scope) ? [scope] : [],
              ),
      };
    }).pipe(Atom.withLabel(`access-environment:${environmentId}`)),
  );
  return Atom.make((get) =>
    [...get(input.presentationsAtom).keys()].flatMap((id) => get(environmentAtom(id)) ?? []),
  ).pipe(Atom.withLabel("access-environments"));
}
