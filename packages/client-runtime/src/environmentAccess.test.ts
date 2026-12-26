import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { createAdvertisedEndpoint } from "@t3tools/shared/advertisedEndpoint";
import { describe, expect, it } from "vite-plus/test";

import {
  endpointDefaultPreferenceKey,
  isTailscaleHttpsEndpoint,
  resolveAccessEnvironmentId,
  selectPairingEndpoint,
} from "./environmentAccess.ts";

describe("selectPairingEndpoint", () => {
  const loopback = createAdvertisedEndpoint({
    id: "desktop-loopback:4780",
    label: "Loopback",
    provider: { id: "desktop-core", label: "Desktop", kind: "core", isAddon: false },
    httpBaseUrl: "http://127.0.0.1:4780",
    reachability: "loopback",
    source: "desktop-core",
  });
  const lan = createAdvertisedEndpoint({
    id: "desktop-lan:http://192.168.1.42:4780",
    label: "LAN",
    provider: { id: "desktop-core", label: "Desktop", kind: "core", isAddon: false },
    httpBaseUrl: "http://192.168.1.42:4780",
    reachability: "lan",
    source: "desktop-core",
  });
  const tailscaleHttps = createAdvertisedEndpoint({
    id: "tailscale-magicdns:https://host.example.ts.net",
    label: "Tailscale HTTPS",
    provider: { id: "tailscale", label: "Tailscale", kind: "private-network", isAddon: false },
    httpBaseUrl: "https://host.example.ts.net",
    reachability: "private-network",
    hostedHttpsCompatibility: "compatible",
    source: "desktop-addon",
  });

  it("prefers the matching saved preference key and falls back past loopback", () => {
    expect(isTailscaleHttpsEndpoint(tailscaleHttps)).toBe(true);
    expect(endpointDefaultPreferenceKey(tailscaleHttps)).toBe("tailscale:magicdns:https");
    expect(
      selectPairingEndpoint([loopback, lan, tailscaleHttps], "tailscale:magicdns:https")?.id,
    ).toBe(tailscaleHttps.id);
    expect(selectPairingEndpoint([loopback, lan])?.id).toBe(lan.id);
  });
});

describe("resolveAccessEnvironmentId", () => {
  const primary = EnvironmentId.make("primary");
  const remote = EnvironmentId.make("remote");

  it("keeps an explicit listed choice, otherwise prefers primary then connected", () => {
    const environments = [
      { environmentId: primary, connected: false },
      { environmentId: remote, connected: true },
    ];
    expect(
      resolveAccessEnvironmentId({ primaryEnvironmentId: primary, environments, selected: remote }),
    ).toBe(remote);
    expect(
      resolveAccessEnvironmentId({ primaryEnvironmentId: primary, environments, selected: null }),
    ).toBe(primary);
    expect(
      resolveAccessEnvironmentId({ primaryEnvironmentId: null, environments, selected: null }),
    ).toBe(remote);
  });
});
