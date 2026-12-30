import type { ExecutionEnvironmentCapabilities } from "@t3tools/contracts/environment";

/** Only a desktop app with a live update control channel can replace a runtime in-app. */
export function supportsServerUpdate(
  capabilities: Pick<ExecutionEnvironmentCapabilities, "serverSelfUpdate" | "desktopAppUpdate">,
): boolean {
  return (
    capabilities.serverSelfUpdate === "desktop-managed" && capabilities.desktopAppUpdate === true
  );
}
