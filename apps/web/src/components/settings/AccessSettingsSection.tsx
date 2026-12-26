import { useAtomValue } from "@effect/atom-react";
import { createAccessSettingsAtom } from "@t3tools/client-runtime/access-settings";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";

import { cloudLinkStateAtom } from "../../cloud/cloudLinkState";
import { hasCloudPublicConfig } from "../../cloud/publicConfig";
import { environmentPresentations } from "../../state/presentation";
import { relayEnvironmentDiscovery } from "../../state/relay";
import { environmentSession } from "../../state/session";
import { accessEnvironmentsAtom } from "./accessEnvironments";

const settingsAtom = createAccessSettingsAtom({
  accessEnvironmentsAtom,
  presentationsAtom: environmentPresentations.presentationsAtom,
  preparedConnectionValueAtom: environmentSession.preparedConnectionValueAtom,
  linkStateAtom: cloudLinkStateAtom,
  relayDiscoveryAtom: relayEnvironmentDiscovery.stateValueAtom,
  cloudConfigured: hasCloudPublicConfig,
});

/** One environment's part in the access settings, for its own T3 Connect row. */
export function useAccessSettingsEnvironment(environmentId: EnvironmentId) {
  return useAtomValue(settingsAtom).find(
    ({ environment }) => environment.environmentId === environmentId,
  );
}
