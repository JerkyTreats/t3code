import type { ServerConfig } from "@t3tools/contracts/server";
import { expect, it } from "vite-plus/test";

import { environmentUpdateView } from "./environmentPage.ts";

const desktop = { serverSelfUpdate: "desktop-managed", desktopAppUpdate: true } as const;

const view = (over: Partial<Parameters<typeof environmentUpdateView>[0]>, refused = false) =>
  environmentUpdateView({
    config: {
      environment: { serverVersion: "0.1.17", capabilities: desktop },
      ...(refused
        ? { refusedUpdates: [{ targetVersion: "0.1.19", reason: "Its disk is full." }] }
        : {}),
    } as unknown as ServerConfig,
    connected: true,
    outdated: false,
    check: { fromVersion: "0.1.17", targetVersion: "0.1.19" },
    checking: false,
    checkError: null,
    update: { status: "idle" },
    accessNote: null,
    ...over,
  });

it("offers an update only where the server can take it, and always asks for one when it must", () => {
  expect(view({}).offer).toMatchObject({ kind: "install", targetVersion: "0.1.19" });
  expect(
    view({
      config: {
        environment: {
          serverVersion: "0.1.17",
          capabilities: { serverSelfUpdate: "boot-service" },
        },
      } as unknown as ServerConfig,
    }).offer?.kind,
  ).toBe("blocked");
  expect(view({}, true).offer).toMatchObject({ kind: "blocked", problem: "Its disk is full." });
  // The server was updated elsewhere since the check.
  expect(view({ check: { fromVersion: "0.1.16", targetVersion: "0.1.17" } }).offer).toBeNull();
  expect(view({ connected: false }).offer).toBeNull();
  // A managed host can give a more specific reason for refusing this release.
  expect(
    view({
      config: {
        environment: {
          serverVersion: "0.1.17",
          capabilities: { serverSelfUpdate: "boot-service" },
        },
        managedPolicy: { organization: "Acme", limits: { updates: { allowNightly: false } } },
      } as unknown as ServerConfig,
      check: { fromVersion: "0.1.17", targetVersion: "0.1.19-nightly.20261229.1" },
    }).offer,
  ).toMatchObject({
    kind: "blocked",
    problem: "Acme manages T3 Code updates. Only stable releases can be installed.",
  });
  // Nightlies of one version differ only by build, which the short names leave out.
  const nightly = view({
    config: {
      environment: {
        serverVersion: "0.1.19-nightly.20261228.3",
        capabilities: desktop,
      },
    } as unknown as ServerConfig,
    check: {
      fromVersion: "0.1.19-nightly.20261228.3",
      targetVersion: "0.1.19-nightly.20261229.6",
    },
  });
  expect(nightly).toMatchObject({
    version: "0.1.19 nightly",
    note: { text: "0.1.19-nightly.20261228.3" },
    offer: { title: "Update to 0.1.19 nightly", line: "A newer build of this version" },
  });
  expect(view({ accessNote: "No permission." }).offer?.kind).toBe("blocked");
  // A server too old for this app says nothing until it is asked for an update.
  expect(view({ config: null, connected: false, outdated: true, check: null }).offer?.kind).toBe(
    "required",
  );
  expect(view({ config: null, connected: false, outdated: true }).offer?.kind).toBe("install");
});
