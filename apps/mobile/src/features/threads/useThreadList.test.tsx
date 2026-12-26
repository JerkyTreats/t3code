import { act, useLayoutEffect } from "react";
import { createRoot } from "react-dom/client";
import { RegistryContext, useAtomValue } from "@effect/atom-react";
import type { OlderSettledShelfEnvironment } from "@t3tools/client-runtime/state/threads";
import { presentThreadShell } from "@t3tools/client-runtime/state/shell";
import * as DateTime from "effect/DateTime";
import { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ServerConfig } from "@t3tools/contracts/server";
import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { expect, it, vi } from "vite-plus/test";

import { createThreadListEnvironmentsAtom } from "../../state/thread-list-environments";
import { olderSettledThreads } from "../../state/threads";
import { makeRawThreadShell } from "../../test-fixtures";
import { useThreadRowProviderInstanceResolver } from "./thread-provider-instance";
import {
  buildThreadListRowItems,
  threadListRowsAreEqual,
} from "@t3tools/client-runtime/state/thread-list";
import { isSimpleActiveInsertion } from "./thread-list-scroll-anchor";
import { useThreadList, useThreadListSnoozePresets } from "./useThreadList";

vi.mock("../../state/threads", () => ({
  olderSettledThreads: { shelfAtom: vi.fn() },
  threadFamilies: { mountRows: () => () => {} },
}));
vi.mock("../../state/atom-registry", () => ({ appAtomRegistry: undefined }));

it("reuses a large thread list across tab renders and updates when its inputs change", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  using _globals = { [Symbol.dispose]: () => vi.unstubAllGlobals() };
  const shelfAtom = Atom.make<ReadonlyMap<EnvironmentId, OlderSettledShelfEnvironment>>(new Map());
  vi.mocked(olderSettledThreads.shelfAtom).mockReturnValue(shelfAtom);
  const registry = AtomRegistry.make();
  using _registry = { [Symbol.dispose]: () => registry.dispose() };
  const environmentId = EnvironmentId.make("environment-1");
  const otherEnvironmentId = EnvironmentId.make("environment-2");
  const threads = Array.from({ length: 1200 }, (_, index) =>
    presentThreadShell(
      index % 2 === 0 ? environmentId : otherEnvironmentId,
      makeRawThreadShell({
        id: ThreadId.make(`thread-${index}`),
        title: `Thread ${index}`,
        settledOverride: index < 150 ? "active" : "settled",
        settledAt: index < 150 ? null : DateTime.makeUnsafe("2026-01-01T00:00:00.000Z"),
      }),
    ),
  );
  const environmentIds = new Set([environmentId, otherEnvironmentId]);
  const input: Parameters<typeof useThreadList>[0] = {
    threads,
    pendingTasks: [],
    environmentId: null,
    projectRefs: null,
    searchQuery: "",
    searchMatches: new Map(),
    settlementEnvironmentIds: environmentIds,
    queuedThreadKeys: new Set(),
    settledLimit: 10,
    now: "2026-01-02T00:00:00.000Z",
    pendingOrder: null,
    shelfPreferencesLoaded: true,
    workingShelfEnabled: true,
    workingShelfExpanded: false,
    snoozedShelfExpanded: false,
    settledShelfExpanded: true,
    selectedThreadKey: null,
  };
  const seen: Array<ReturnType<typeof useThreadList>> = [];
  function Probe(props: { input: typeof input; tab: string }) {
    return (
      <RegistryContext value={registry}>
        <ListProbe {...props} />
      </RegistryContext>
    );
  }
  function ListProbe(props: { input: typeof input; tab: string }) {
    const result = useThreadList(props.input);
    useLayoutEffect(() => {
      seen.push(result);
    });
    return <div>{props.tab}</div>;
  }

  const root = createRoot(document.createElement("div"));
  using _root = { [Symbol.dispose]: () => act(() => root.unmount()) };
  await act(async () => root.render(<Probe input={{ ...input }} tab="chats" />));
  const initial = seen.at(-1)!;
  expect(initial.layout.items).toHaveLength(160);
  expect(initial.layout.settledCount).toBe(1050);

  for (const tab of ["pullRequests", "chats", "settings", "chats"]) {
    await act(async () => root.render(<Probe input={{ ...input }} tab={tab} />));
    expect(seen.at(-1)!.olderSettledShelf.isListed).toBe(initial.olderSettledShelf.isListed);
    expect(seen.at(-1)!.olderSettledShelf.unloadedCount).toBe(
      initial.olderSettledShelf.unloadedCount,
    );
    expect(seen.at(-1)!.layout).toBe(initial.layout);
    expect(seen.at(-1)!.items).toBe(initial.items);
  }

  const nextMinute = { ...input, now: "2026-01-02T00:01:00.000Z" };
  await act(async () => root.render(<Probe input={nextMinute} tab="chats" />));
  expect(seen.at(-1)!.layout).toBe(initial.layout);
  expect(seen.at(-1)!.items).not.toBe(initial.items);
  // Rows whose labels hold still compare equal, so the recycler leaves them alone.
  expect(
    seen
      .at(-1)!
      .items.filter((item, index) => !threadListRowsAreEqual(initial.items[index]!, item)),
  ).toEqual([]);

  await act(async () => root.render(<Probe input={{ ...input, environmentId }} tab="chats" />));
  expect(seen.at(-1)!.layout.items).toHaveLength(85);
  expect(seen.at(-1)!.layout.settledCount).toBe(525);
  expect(
    seen.at(-1)!.layout.items.every((item) => item.thread.environmentId === environmentId),
  ).toBe(true);

  const queuedThreadKeys = new Set([`${environmentId}:thread-150`]);
  await act(async () => root.render(<Probe input={{ ...input, queuedThreadKeys }} tab="chats" />));
  const queued = seen.at(-1)!;
  expect(queued.layout.items).toHaveLength(161);
  expect(queued.layout.settledCount).toBe(1049);
  expect(
    queued.items.find(
      (item) => item.type === "list-thread" && item.item.thread.id === "thread-150",
    ),
  ).toMatchObject({ hasQueuedMessages: true, item: { variant: "card" } });

  await act(async () => root.render(<Probe input={{ ...input, settledLimit: 35 }} tab="chats" />));
  expect(seen.at(-1)!.layout.items).toHaveLength(185);

  const updatedThreads = threads.map((thread) =>
    thread.id === "thread-0" ? { ...thread, title: "Updated title" } : thread,
  );
  await act(async () =>
    root.render(<Probe input={{ ...input, threads: updatedThreads }} tab="chats" />),
  );
  expect(
    seen.at(-1)!.layout.items.find((item) => item.thread.id === "thread-0")?.thread.title,
  ).toBe("Updated title");

  await act(async () =>
    root.render(
      <Probe
        input={{ ...input, threads: updatedThreads, searchQuery: "Updated title" }}
        tab="chats"
      />,
    ),
  );
  expect(seen.at(-1)!.layout.items.map((item) => item.thread.title)).toEqual(["Updated title"]);
  const search = seen.at(-1)!;
  await act(async () =>
    root.render(
      <Probe
        input={{ ...nextMinute, threads: updatedThreads, searchQuery: "Updated title" }}
        tab="chats"
      />,
    ),
  );
  expect(seen.at(-1)!.layout).not.toBe(search.layout);
  expect(seen.at(-1)!.layout.items.map((item) => item.thread.title)).toEqual(["Updated title"]);

  const clockThreads = threads.map((thread) =>
    thread.id === "thread-0" ? { ...thread, snoozedUntil: "2026-01-02T00:00:30.000Z" } : thread,
  );
  const clockInput = { ...input, threads: clockThreads, snoozedShelfExpanded: true };
  await act(async () => root.render(<Probe input={clockInput} tab="chats" />));
  const beforeClock = seen.at(-1)!;
  expect(beforeClock.layout.snoozedCount).toBe(1);
  expect(beforeClock.layout.items.find((item) => item.thread.id === "thread-0")?.snoozed).toBe(
    true,
  );
  await act(async () => root.render(<Probe input={clockInput} tab="settings" />));
  expect(seen.at(-1)!.items).toBe(beforeClock.items);

  await act(async () =>
    root.render(<Probe input={{ ...clockInput, now: "2026-01-02T00:00:10.000Z" }} tab="chats" />),
  );
  expect(seen.at(-1)!.layout).toBe(beforeClock.layout);
  expect(seen.at(-1)!.layout.snoozedCount).toBe(1);

  await act(async () =>
    root.render(<Probe input={{ ...clockInput, now: "2026-01-02T00:01:00.000Z" }} tab="chats" />),
  );
  const afterClock = seen.at(-1)!;
  expect(afterClock.items).not.toBe(beforeClock.items);
  expect(afterClock.layout.snoozedCount).toBe(0);
  expect(afterClock.layout.items.find((item) => item.thread.id === "thread-0")?.snoozed).toBe(
    false,
  );
  await act(async () =>
    root.render(<Probe input={{ ...clockInput, now: "2026-01-02T00:02:00.000Z" }} tab="chats" />),
  );
  expect(seen.at(-1)!.layout).toBe(afterClock.layout);
  expect(seen.at(-1)!.items).not.toBe(afterClock.items);

  await act(async () =>
    root.render(<Probe input={{ ...clockInput, now: "2026-01-02T00:00:20.000Z" }} tab="chats" />),
  );
  expect(seen.at(-1)!.layout.snoozedCount).toBe(1);
  expect(seen.at(-1)!.layout.items.find((item) => item.thread.id === "thread-0")?.snoozed).toBe(
    true,
  );
  await act(async () => root.render(<Probe input={input} tab="chats" />));
  const before = "2026-01-01T12:00:00.000Z";
  const older = {
    before,
    beforeMs: Date.parse(before),
    counts: new Map([[ProjectId.make("project-test"), 575]]),
  };
  await act(async () => {
    registry.set(
      shelfAtom,
      new Map([
        [
          environmentId,
          {
            older,
            pages: { reads: [], frontier: { settledAt: before }, status: "pending" },
          },
        ],
      ]),
    );
  });
  const loading = seen.at(-1)!;
  expect(loading.layout.settledCount).toBe(1100);
  expect(loading.layout.listedSettledThreads).toHaveLength(0);
  expect(loading.layout.items).toHaveLength(150);
  expect(loading.olderSettledShelf.isListed(threads[150]!)).toBe(false);
  await act(async () => root.render(<Probe input={input} tab="settings" />));
  expect(seen.at(-1)!.items).toBe(loading.items);

  await act(async () => {
    registry.set(
      shelfAtom,
      new Map([
        [
          environmentId,
          {
            older,
            pages: { reads: [], frontier: null, status: "ready" },
          },
        ],
      ]),
    );
  });
  const loaded = seen.at(-1)!;
  expect(loaded.layout.settledCount).toBe(1100);
  expect(loaded.layout.items).toHaveLength(160);
  expect(loaded.olderSettledShelf.isListed(threads[150]!)).toBe(true);
  expect(loaded.items).not.toBe(loading.items);
});

it("keeps list layout, resolvers, and unaffected rows stable across 12 hosts becoming ready while updating real changes", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  using _globals = { [Symbol.dispose]: () => vi.unstubAllGlobals() };
  const shelfAtom = Atom.make<ReadonlyMap<EnvironmentId, OlderSettledShelfEnvironment>>(new Map());
  vi.mocked(olderSettledThreads.shelfAtom).mockReturnValue(shelfAtom);
  const registry = AtomRegistry.make();
  using _registry = { [Symbol.dispose]: () => registry.dispose() };

  const hostIds = Array.from({ length: 12 }, (_, index) =>
    EnvironmentId.make(`host-${String(index + 1).padStart(2, "0")}`),
  );
  const makeServerConfig = (
    hostNumber: number,
    overrides?: { readonly displayName?: string; readonly snoozeMinutes?: number },
  ) =>
    ({
      providers: [
        {
          instanceId: "codex",
          driver: "codex",
          enabled: true,
          displayName: overrides?.displayName ?? `Codex ${hostNumber}`,
          accentColor: "#3b82f6",
        },
      ],
      environment: { capabilities: {}, platform: { machine: "laptop" } },
      settings: {
        snoozePresets: [{ kind: "after", minutes: overrides?.snoozeMinutes ?? 60 }],
      },
    }) as unknown as ServerConfig;

  const configsAtom = Atom.make<ReadonlyMap<EnvironmentId, ServerConfig>>(
    new Map(hostIds.map((id, index) => [id, makeServerConfig(index + 1)])),
  );
  const connectedAtom = Atom.make<ReadonlyArray<EnvironmentId>>([]);
  const environmentsAtom = createThreadListEnvironmentsAtom(configsAtom, connectedAtom);

  // Only the last two hosts hold pinned rows; the first ten hold only active rows.
  const threads = hostIds.flatMap((environmentId, hostIndex) =>
    Array.from({ length: 4 }, (_, threadIndex) =>
      presentThreadShell(
        environmentId,
        makeRawThreadShell({
          id: ThreadId.make(`thread-${hostIndex + 1}-${threadIndex}`),
          title: `Host ${hostIndex + 1} thread ${threadIndex}`,
          pinnedAt:
            hostIndex >= 10 && threadIndex === 0
              ? DateTime.makeUnsafe(`2026-01-01T00:${String(hostIndex).padStart(2, "0")}:00.000Z`)
              : null,
          settledOverride: "active",
          settledAt: null,
        }),
      ),
    ),
  );
  const pendingTasks: Parameters<typeof useThreadList>[0]["pendingTasks"] = [];
  const searchMatches = new Map();
  const queuedThreadKeys = new Set<string>();
  const now = "2026-01-02T00:00:00.000Z";

  interface Seen {
    readonly list: ReturnType<typeof useThreadList>;
    readonly snoozePresets: ReturnType<typeof useThreadListSnoozePresets>["presetsByEnvironment"];
    readonly providerResolver: ReturnType<typeof useThreadRowProviderInstanceResolver>;
    readonly firstProvider: ReturnType<ReturnType<typeof useThreadRowProviderInstanceResolver>>;
  }
  const seen: Seen[] = [];

  function Probe(props: { workingShelfEnabled: boolean }) {
    const envs = useAtomValue(environmentsAtom);
    const { presetsByEnvironment: snoozePresets } = useThreadListSnoozePresets(
      envs.snoozePresetsByEnvironmentId,
      now,
    );
    const providerResolver = useThreadRowProviderInstanceResolver(envs.providersByEnvironmentId);
    const firstProvider = providerResolver(threads[0]!);
    const list = useThreadList({
      threads,
      pendingTasks,
      environmentId: null,
      projectRefs: null,
      searchQuery: "",
      searchMatches,
      settlementEnvironmentIds: envs.settlementEnvironmentIds,
      queuedThreadKeys,
      settledLimit: 10,
      now,
      pendingOrder: null,
      shelfPreferencesLoaded: true,
      workingShelfEnabled: props.workingShelfEnabled,
      workingShelfExpanded: false,
      snoozedShelfExpanded: false,
      settledShelfExpanded: false,
      selectedThreadKey: null,
    });
    useLayoutEffect(() => {
      seen.push({ list, snoozePresets, providerResolver, firstProvider });
    });
    return null;
  }

  const root = createRoot(document.createElement("div"));
  using _root = { [Symbol.dispose]: () => act(() => root.unmount()) };
  await act(async () =>
    root.render(
      <RegistryContext value={registry}>
        <Probe workingShelfEnabled={true} />
      </RegistryContext>,
    ),
  );
  const initial = seen.at(-1)!;
  expect(initial.firstProvider?.displayName).toBe("Codex 1");

  const pinnedRow = (items: Seen["list"]["items"], hostId: EnvironmentId, threadId: string) =>
    items.find(
      (item) =>
        item.type === "list-thread" &&
        item.item.thread.environmentId === hostId &&
        item.item.thread.id === threadId,
    );

  expect(pinnedRow(initial.list.items, hostIds[10]!, "thread-11-0")).toMatchObject({
    reorderSupported: false,
    canMoveUp: false,
    canMoveDown: false,
  });

  // Fork: conversation order owns placement, so no host becoming ready offers reordering,
  // and the layout, items, presets, and provider resolver stay identical.
  for (let index = 0; index < 12; index += 1) {
    await act(async () => registry.set(connectedAtom, hostIds.slice(0, index + 1)));
    const current = seen.at(-1)!;
    expect(current.list.layout).toBe(initial.list.layout);
    expect(current.list.items).toBe(initial.list.items);
    expect(current.snoozePresets).toBe(initial.snoozePresets);
    expect(current.providerResolver).toBe(initial.providerResolver);
    expect(current.firstProvider).toBe(initial.firstProvider);
  }
  expect(pinnedRow(seen.at(-1)!.list.items, hostIds[11]!, "thread-12-0")).toMatchObject({
    reorderSupported: false,
    canMoveUp: false,
    canMoveDown: false,
  });

  // Real provider and snooze preset changes propagate immediately.
  const updatedConfigs = new Map(registry.get(configsAtom));
  updatedConfigs.set(
    hostIds[0]!,
    makeServerConfig(1, { displayName: "Renamed", snoozeMinutes: 90 }),
  );
  await act(async () => registry.set(configsAtom, updatedConfigs));
  const afterConfigChange = seen.at(-1)!;
  expect(afterConfigChange.providerResolver).not.toBe(initial.providerResolver);
  expect(afterConfigChange.firstProvider?.displayName).toBe("Renamed");
  expect(afterConfigChange.snoozePresets).not.toBe(initial.snoozePresets);
});

it("anchors a scrolled thread list only when new active chats are inserted", () => {
  const env = EnvironmentId.make("environment-1");
  const row = (id: string, variant: "card" | "slim" = "card", pinned = false) => ({
    thread: presentThreadShell(env, makeRawThreadShell({ id: ThreadId.make(id), title: id })),
    variant,
    snoozed: false,
    pinned,
    wokeAt: null,
    isLast: false,
  });
  const list = (ids: ReadonlyArray<ReturnType<typeof row>>) =>
    buildThreadListRowItems({
      items: ids,
      pendingTasks: [],
      settledCount: 1,
      settledShelfExpanded: true,
      settledShelfHeaderIndex: ids.length - 1,
    });
  const [pinned, a1, a2, settled] = [
    row("p1", "card", true),
    row("a1"),
    row("a2"),
    row("s1", "slim"),
  ];
  const base = list([pinned, a1, a2, settled]);

  expect(isSimpleActiveInsertion(base, list([pinned, row("n1"), row("n2"), a1, a2, settled]))).toBe(
    true,
  );
  // A removal, a new pin or a moved row changes rows the reader sees, so the list does not anchor.
  expect(isSimpleActiveInsertion(base, list([pinned, row("n1"), a2, settled]))).toBe(false);
  expect(
    isSimpleActiveInsertion(base, list([pinned, row("p2", "card", true), a1, a2, settled])),
  ).toBe(false);
  expect(isSimpleActiveInsertion(base, list([pinned, row("n1"), a2, a1, settled]))).toBe(false);
});
