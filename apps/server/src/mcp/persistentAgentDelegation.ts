import type { OrchestrationV2AppThread } from "@t3tools/contracts/orchestrationV2";
import {
  OrchestratorMcpFailure,
  type OrchestratorMcpCapabilitiesResult,
  type OrchestratorMcpTarget,
} from "@t3tools/contracts/orchestratorMcp";
import type { PersistentAgentId } from "@t3tools/contracts/persistentAgents";
import { foldSearchText } from "@t3tools/shared/path";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

import * as PersistentAgents from "../persistentAgents/PersistentAgents.ts";

type Parent = Pick<OrchestrationV2AppThread, "projectId" | "linkOrigin">;

export const conflictsWithAgent = (target: OrchestratorMcpTarget | undefined) =>
  target?.providerInstanceId !== undefined ||
  target?.driverKind !== undefined ||
  target?.model !== undefined ||
  target?.options !== undefined;

const unavailable = (message: string) =>
  new OrchestratorMcpFailure({
    code: "invalid_request",
    message,
  });

export const make = Effect.gen(function* () {
  const service = Option.getOrUndefined(
    yield* Effect.serviceOption(PersistentAgents.PersistentAgents),
  );
  return {
    discover: Effect.fnUntraced(function* (
      parent: Parent | undefined,
      search: string | undefined,
    ): Effect.fn.Return<Pick<OrchestratorMcpCapabilitiesResult, "agents" | "omittedAgents">> {
      if (parent === undefined || parent.linkOrigin !== undefined || service === undefined)
        return {};
      // A damaged catalog must leave provider discovery available to ordinary delegations.
      const all = yield* service.discover(parent.projectId).pipe(Effect.orElseSucceed(() => []));
      const query = foldSearchText(search ?? "").trim();
      const matches = query ? all.filter(({ name }) => foldSearchText(name).includes(query)) : all;
      if (matches.length === 0) return {};
      const agents = matches.slice(0, 20);
      return {
        agents,
        ...(matches.length > agents.length
          ? { omittedAgents: matches.length - agents.length }
          : {}),
      };
    }),
    resolve: (parent: Parent, id: PersistentAgentId) =>
      service === undefined
        ? Effect.fail(unavailable("Saved agents are unavailable on this server."))
        : service.resolveDelegation({ projectId: parent.projectId, id }).pipe(
            Effect.mapError((error) => unavailable(error.message)),
            Effect.map(({ instanceId, model, options }): OrchestratorMcpTarget => ({
              providerInstanceId: instanceId,
              model,
              options,
            })),
          ),
  };
});
