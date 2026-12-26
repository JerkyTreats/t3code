import type { AcpRegistryImportSessionInput } from "@t3tools/contracts/acpRegistry";
import type { OrchestrationClientOrigin } from "@t3tools/contracts/applicationEvent";
import type { CommandId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ProviderDriverKind } from "@t3tools/contracts/providerInstance";
import type { ThreadLaunchInput } from "../orchestration-v2/ThreadLaunchService.ts";

/** Builds ACP import provenance from the admitted connection, including legacy origins. */
export const makeImportedAcpThreadLaunchInput = (options: {
  readonly input: AcpRegistryImportSessionInput;
  readonly commandId: CommandId;
  readonly threadId?: ThreadId;
  readonly driver: ProviderDriverKind;
  readonly model: string;
  readonly clientOrigin: OrchestrationClientOrigin;
}) => {
  const { input, commandId, threadId, driver, model, clientOrigin } = options;
  return {
    commandId,
    ...(threadId === undefined ? {} : { threadId }),
    projectId: input.projectId,
    title: input.title ?? "Imported ACP session",
    modelSelection: { instanceId: input.instanceId, model },
    runtimeMode: "approval-required",
    interactionMode: "default",
    workspaceStrategy: { type: "root" },
    importedNativeThread: {
      ref: { driver, nativeId: input.sessionId, strength: "strong" },
      metadata: {
        itemIdentityVersion: 2,
        ...(input.title === undefined ? {} : { title: input.title }),
        ...(input.updatedAt === undefined ? {} : { updatedAt: input.updatedAt }),
      },
    },
    createdBy: "user",
    creationSource: "web",
    ...(clientOrigin.surface === undefined ? {} : { creationSurface: clientOrigin.surface }),
  } satisfies ThreadLaunchInput;
};
