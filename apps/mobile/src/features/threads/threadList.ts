import {
  adjacentGroupMembers,
  threadGroupIcons,
  type ThreadGroupRow,
} from "@t3tools/client-runtime/state/thread-groups";
import { mSource, msg, plural, part as gtPart } from "gt-react-native";
import {
  canSnooze,
  effectiveSnoozed,
  resolveSnoozePresets,
  snoozeWakeLabel,
  type SnoozePreset,
} from "@t3tools/client-runtime/state/thread-settled";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import {
  filterSearchableThreads,
  threadSearchMatchKey,
} from "@t3tools/client-runtime/state/thread-search";
import { foldSearchQuery } from "@t3tools/shared/paletteSearch";
import {
  buildProjectFolderSections,
  createMemoizedSettledThreadSorter,
  createThreadListTimeLabelResolver,
  deriveThreadListShelves,
  filterVisibleThreadListThreads,
  layoutThreadGroupSection,
  resolveThreadListWokeAt,
  threadListRowsAreEqual as sharedThreadListRowsAreEqual,
  partitionThreadList,
  withThreadGroupHeadings,
  type ThreadListSection,
  type ThreadListGroupHeading,
  type ThreadListGroupHeadingPlacement,
  type ThreadListGroupListItem,
  resolveThreadListSection,
  searchThreadList,
  spliceProjectFolderListItems,
  THREAD_LIST_SETTLED_INITIAL_COUNT,
  THREAD_LIST_SETTLED_PAGE_COUNT,
  type ThreadListProjectFolder,
  type ThreadListProjectFolderListItem,
  type ThreadListProjectFolderMoreListItem,
  type ThreadListProjectFolders,
  type ThreadListVariant,
} from "@t3tools/client-runtime/state/thread-list";
import {
  sortActiveThreadsByOrderKey,
  sortPinnedThreadsByOrderKey,
} from "@t3tools/client-runtime/state/thread-sort";
import type { EnvironmentId, ProjectId } from "@t3tools/contracts";
import type { SnoozePresetSetting } from "@t3tools/contracts/settings";

import type { ThreadMoveAvailability } from "./threadOrder";

import type { PendingNewTask } from "../../state/use-pending-new-tasks";
import type { MessageResolver } from "../../i18n/messages";

import {
  applyPendingThreadOrder,
  reconcilePendingThreadOrder,
  type PendingThreadOrder,
} from "./threadOrder";

export {
  layoutThreadListRowMenuActions,
  nextSnoozeWakeAfter,
  resolveThreadListProviderStack,
  resolveThreadListRowStatus,
  resolveThreadListSnoozeGateExpiryMs,
  resolveThreadListSnoozeMenuSelection,
  resolveThreadListSnoozePresets,
  resolveThreadListStatus,
  threadHasUnseenCompletion,
  threadListInboxReturns,
  threadListLayoutTime,
  type ThreadListStatus,
} from "@t3tools/client-runtime/state/thread-list";

export {
  resolveThreadListWokeAt,
  THREAD_LIST_SETTLED_INITIAL_COUNT,
  THREAD_LIST_SETTLED_PAGE_COUNT,
};

export function resolveThreadListSnoozePresetsByEnvironment(
  presetsByEnvironment: ReadonlyMap<EnvironmentId, ReadonlyArray<SnoozePresetSetting> | undefined>,
  now: string,
  resolve: MessageResolver,
  // Keep the memo keyed to the catalog even if its resolver retains its identity.
  _locale: string,
): ReadonlyMap<EnvironmentId, ReadonlyArray<SnoozePreset>> {
  const bySettings = new Map<
    ReadonlyArray<SnoozePresetSetting> | undefined,
    ReadonlyArray<SnoozePreset>
  >();
  const date = new Date(now);
  return new Map(
    Array.from(presetsByEnvironment, ([environmentId, settings]) => {
      let presets = bySettings.get(settings);
      if (!presets) {
        presets = resolveSnoozePresets(date, presetOptions(settings), resolve);
        bySettings.set(settings, presets);
      }
      return [environmentId, presets];
    }),
  );
}

function presetOptions(presets: ReadonlyArray<SnoozePresetSetting> | undefined) {
  return presets ? { presets } : {};
}

export function threadListShowMoreAccessibilityLabel(
  hiddenCount: number,
  resolve: MessageResolver = mSource,
): string {
  return resolve(
    msg`${plural(
      { count: Math.min(hiddenCount, THREAD_LIST_SETTLED_PAGE_COUNT) },
      {
        one: gtPart`Show ${{ count: Math.min(hiddenCount, THREAD_LIST_SETTLED_PAGE_COUNT) }} more settled thread`,
        other: gtPart`Show ${{ count: Math.min(hiddenCount, THREAD_LIST_SETTLED_PAGE_COUNT) }} more settled threads`,
      },
    )}`,
  );
}

export function threadListRowAccessibilityLabel(
  input: {
    readonly title: string;
    readonly variant: ThreadListVariant;
    readonly woke: boolean;
    readonly statusLabel: string | undefined;
    readonly timeLabel: string;
    readonly snoozeWakeLabel: string | undefined;
    readonly providerNameLabel: string | null;
    readonly hasQueuedMessages: boolean;
    readonly regeneratingTitle: boolean;
  },
  resolve: MessageResolver = mSource,
): string {
  // Mirrors the row's meta line: a card shows Woke, else its status, else the time.
  const meta =
    input.variant === "slim"
      ? (input.snoozeWakeLabel ?? input.timeLabel)
      : input.woke
        ? resolve(msg({ context: "thread came back from snooze" })`Woke`)
        : (input.statusLabel ?? input.timeLabel);
  // Leaves out empty parts, such as a ready row's time label while its Done is hidden.
  return [
    input.title,
    meta,
    input.providerNameLabel,
    input.hasQueuedMessages ? resolve(msg("messages queued to send")) : null,
    input.regeneratingTitle ? resolve(msg("regenerating title")) : null,
  ]
    .filter(Boolean)
    .join(", ");
}

export function getThreadListOrderedSection(input: {
  readonly threads: readonly EnvironmentThreadShell[];
  readonly section: "pinned" | "active";
  readonly pendingOrder?: PendingThreadOrder | null;
  readonly now: string;
  readonly delegatedUnderParent?: ReadonlySet<string>;
  readonly queuedThreadKeys?: ReadonlySet<string>;
}): EnvironmentThreadShell[] {
  const queuedThreadKeys = input.queuedThreadKeys?.size ? input.queuedThreadKeys : undefined;
  const visible = filterVisibleThreadListThreads(input.threads, {
    delegatedUnderParent: input.delegatedUnderParent,
  });
  const threads = visible.filter((thread) => {
    const snoozed = effectiveSnoozed(thread, { now: input.now });
    const settled =
      thread.settledOverride === "settled" &&
      queuedThreadKeys?.has(`${thread.environmentId}:${thread.id}`) !== true;
    return (
      resolveThreadListSection({ snoozed, settled, pinned: thread.pinnedAt != null }) ===
      input.section
    );
  });
  const ordered =
    input.section === "pinned"
      ? sortPinnedThreadsByOrderKey(threads)
      : sortActiveThreadsByOrderKey(threads, undefined, visible);
  const pending =
    input.pendingOrder?.section === input.section
      ? reconcilePendingThreadOrder(input.pendingOrder, ordered)
      : null;
  // Moves plan against the visible order, which keeps group members together.
  return [
    ...adjacentGroupMembers(
      applyPendingThreadOrder(ordered, input.section, pending),
      input.section !== "pinned",
    ),
  ];
}

export interface ThreadListItem {
  readonly outline?: ThreadGroupRow | undefined;
  /** The last row its group's heading lists. */
  readonly groupEnd?: boolean;
  /** Its group holds the selected thread. */
  readonly groupActive?: boolean;
  readonly thread: EnvironmentThreadShell;
  readonly variant: ThreadListVariant;
  readonly snoozed: boolean;
  readonly pinned: boolean;
  readonly wokeAt: string | null;
  readonly isLast: boolean;
}

export interface ThreadListLayout {
  readonly items: ThreadListItem[];
  readonly projectFolders?: ReadonlyArray<ThreadListProjectFolder> | null;
  readonly hiddenSettledCount: number;
  /** The settled rows the shelf may list, before its visible limit. */
  readonly listedSettledThreads: ReadonlyArray<EnvironmentThreadShell>;
  readonly workingCount: number;
  readonly workingShelfHeaderIndex: number | null;
  readonly snoozedCount: number;
  readonly snoozedShelfHeaderIndex: number | null;
  readonly settledCount: number;
  readonly settledShelfHeaderIndex: number | null;
  /** Arm a timeout here to repartition at snooze expiry rather than the next minute tick. */
  readonly nextSnoozeWakeAt: string | null;
  /** Threads listed only because their messages match the search. */
  readonly contentOnlyThreadKeys: ReadonlySet<string>;
  /** In list order. */
  readonly groupHeadings?: ReadonlyArray<ThreadListGroupHeadingPlacement>;
}

export interface ThreadListThreadRow {
  readonly type: "list-thread";
  readonly key: string;
  readonly item: ThreadListItem;
  readonly snoozeWakeLabelText: string | undefined;
  readonly timeLabel: string;
  readonly snoozePresetMinute: string | undefined;
  readonly showTrailingDivider: boolean;
  /** Include queued state in item equality; outbox writes do not update thread shells. */
  readonly hasQueuedMessages: boolean;
  readonly reorderSupported: boolean;
  readonly canMoveUp: boolean;
  readonly canMoveDown: boolean;
}

export interface ThreadListPendingListItem {
  readonly type: "list-pending";
  readonly key: string;
  readonly pendingTask: PendingNewTask;
  readonly showPendingDivider: boolean;
  readonly showTrailingDivider: boolean;
}

export interface ThreadListWorkingShelfListItem {
  readonly type: "list-working-shelf";
  readonly key: "list-working-shelf";
  readonly count: number;
  readonly expanded: boolean;
  readonly disabled: boolean;
}

export interface ThreadListSnoozedShelfListItem {
  readonly type: "list-snoozed-shelf";
  readonly key: "list-snoozed-shelf";
  readonly count: number;
  readonly expanded: boolean;
  /** Include disabled state in item equality; recycled cells ignore render-closure updates. */
  readonly disabled: boolean;
}

export interface ThreadListSettledShelfListItem {
  readonly type: "list-settled-shelf";
  readonly key: "list-settled-shelf";
  readonly count: number;
  readonly expanded: boolean;
  readonly disabled: boolean;
}

export type ThreadListRowItem =
  | ThreadListThreadRow
  | ThreadListGroupListItem
  | ThreadListPendingListItem
  | ThreadListProjectFolderListItem
  | ThreadListProjectFolderMoreListItem
  | ThreadListWorkingShelfListItem
  | ThreadListSnoozedShelfListItem
  | ThreadListSettledShelfListItem;

export function isThreadListRowItem(value: { readonly type: string }): value is ThreadListRowItem {
  return (
    value.type === "list-thread" ||
    value.type === "list-group" ||
    value.type === "list-pending" ||
    value.type === "list-project-folder" ||
    value.type === "list-project-folder-more" ||
    value.type === "list-working-shelf" ||
    value.type === "list-snoozed-shelf" ||
    value.type === "list-settled-shelf"
  );
}

/** Compare rebuilt items by content so minute ticks and partition runs do not re-render every mounted row. */
export function threadListRowsAreEqual(
  previous: ThreadListRowItem,
  item: ThreadListRowItem,
): boolean {
  if (
    previous.type === "list-thread" &&
    item.type === "list-thread" &&
    previous.reorderSupported !== item.reorderSupported
  )
    return false;
  return sharedThreadListRowsAreEqual(previous, item);
}

export function buildThreadListRowItems(input: {
  readonly items: ReadonlyArray<ThreadListItem>;
  readonly pendingTasks: ReadonlyArray<PendingNewTask>;
  readonly projectFolders?: ThreadListLayout["projectFolders"];
  readonly workingCount?: number;
  readonly workingShelfExpanded?: boolean;
  readonly workingShelfHeaderIndex?: number | null;
  readonly snoozedCount?: number;
  readonly snoozedShelfExpanded?: boolean;
  readonly snoozedShelfHeaderIndex?: number | null;
  readonly settledCount?: number;
  readonly settledShelfExpanded?: boolean;
  readonly settledShelfHeaderIndex?: number | null;
  readonly snoozeLabelNow?: string;
  readonly snoozeEnvironmentIds?: ReadonlySet<EnvironmentId>;
  readonly pinReorderEnvironmentIds?: ReadonlySet<EnvironmentId>;
  readonly activeReorderEnvironmentIds?: ReadonlySet<EnvironmentId>;
  readonly workingShelfEnabled?: boolean;
  readonly queuedThreadKeys?: ReadonlySet<string>;
  readonly moveAvailability?: ReadonlyMap<string, ThreadMoveAvailability>;
  readonly shelfPreferencesLoading?: boolean;
  readonly groupHeadings?: ThreadListLayout["groupHeadings"];
  readonly resolve?: MessageResolver;
}): ThreadListRowItem[] {
  const resolve = input.resolve ?? mSource;
  const timeLabel = createThreadListTimeLabelResolver(resolve);
  const queuedThreadKeys = input.queuedThreadKeys?.size ? input.queuedThreadKeys : undefined;
  const headings = input.groupHeadings ?? [];
  // A Snoozed heading that shows one wake time for its rows replaces their own labels.
  const sharedWakeGroups = new Set(
    headings.flatMap(({ heading }) => (heading.sharedWakeAt !== null ? [heading.group.id] : [])),
  );
  const threadItems = input.items.map((item): ThreadListRowItem => {
    const snoozeWakeLabelText =
      item.snoozed &&
      item.thread.snoozedUntil != null &&
      input.snoozeLabelNow !== undefined &&
      !(item.thread.group && sharedWakeGroups.has(item.thread.group.id))
        ? snoozeWakeLabel(item.thread.snoozedUntil, { now: input.snoozeLabelNow }, resolve)
        : undefined;
    // Put the clock on items so recycler equality limits ticks to rows displaying snooze preset times.
    const snoozePresetMinute =
      !item.snoozed &&
      input.snoozeLabelNow !== undefined &&
      (input.snoozeEnvironmentIds?.has(item.thread.environmentId) ?? true) &&
      canSnooze(item.thread, { now: input.snoozeLabelNow })
        ? input.snoozeLabelNow
        : undefined;
    const move =
      item.variant === "card"
        ? input.moveAvailability?.get(`${item.thread.environmentId}:${item.thread.id}`)
        : undefined;
    const reorderSupported =
      !item.snoozed &&
      (item.pinned
        ? input.pinReorderEnvironmentIds?.has(item.thread.environmentId) === true
        : input.workingShelfEnabled !== true &&
          input.activeReorderEnvironmentIds?.has(item.thread.environmentId) === true);
    return {
      type: "list-thread",
      key: `list-thread:${item.thread.environmentId}:${item.thread.id}`,
      item,
      snoozeWakeLabelText,
      timeLabel: timeLabel(item, snoozeWakeLabelText !== undefined),
      snoozePresetMinute,
      showTrailingDivider: false,
      hasQueuedMessages:
        queuedThreadKeys?.has(`${item.thread.environmentId}:${item.thread.id}`) === true,
      reorderSupported,
      canMoveUp: move?.canMoveUp === true,
      canMoveDown: move?.canMoveDown === true,
    };
  });
  const pendingItems = input.pendingTasks.map((pendingTask, index): ThreadListRowItem => ({
    type: "list-pending",
    key: `list-${pendingTask.key}`,
    pendingTask,
    showPendingDivider: index === 0,
    showTrailingDivider: false,
  }));
  const workingCount = input.workingCount ?? 0;
  const workingShelfHeaderIndex = input.workingShelfHeaderIndex ?? null;
  const snoozedCount = input.snoozedCount ?? 0;
  const snoozedShelfHeaderIndex = input.snoozedShelfHeaderIndex ?? null;
  const settledCount = input.settledCount ?? 0;
  const settledShelfHeaderIndex = input.settledShelfHeaderIndex ?? null;
  const snoozedEnd = settledShelfHeaderIndex ?? threadItems.length;
  const workingEnd = snoozedShelfHeaderIndex ?? snoozedEnd;
  const activeEnd = workingShelfHeaderIndex ?? workingEnd;
  const shelfDisabled = input.shelfPreferencesLoading === true;
  const toGroupItem = (heading: ThreadListGroupHeading): ThreadListGroupListItem => ({
    type: "list-group",
    key: `list-${heading.key}`,
    heading,
    sharedWakeLabelText:
      heading.sharedWakeAt !== null && input.snoozeLabelNow !== undefined
        ? snoozeWakeLabel(heading.sharedWakeAt, { now: input.snoozeLabelNow }, resolve)
        : undefined,
  });
  const section = (start: number, end: number, sections: ReadonlyArray<ThreadListSection>) =>
    withThreadGroupHeadings(threadItems, start, end, headings, sections, toGroupItem);
  const folders = input.projectFolders;
  // Folders list only the active section, whose rows have no headings.
  const pinnedEnd = folders?.[0]?.startIndex ?? activeEnd;
  const result: ThreadListRowItem[] = [
    ...pendingItems,
    ...(folders != null
      ? [
          ...section(0, pinnedEnd, ["pinned"]),
          ...spliceProjectFolderListItems(threadItems, activeEnd, folders, shelfDisabled).slice(
            pinnedEnd,
          ),
        ]
      : section(0, activeEnd, ["pinned", "active"])),
  ];
  if (workingShelfHeaderIndex !== null && workingCount > 0) {
    result.push({
      type: "list-working-shelf",
      key: "list-working-shelf",
      count: workingCount,
      expanded: input.workingShelfExpanded === true,
      disabled: shelfDisabled,
    });
    result.push(...section(workingShelfHeaderIndex, workingEnd, ["working"]));
  }
  if (snoozedShelfHeaderIndex !== null && snoozedCount > 0) {
    result.push({
      type: "list-snoozed-shelf",
      key: "list-snoozed-shelf",
      count: snoozedCount,
      expanded: input.snoozedShelfExpanded === true,
      disabled: shelfDisabled,
    });
    result.push(...section(snoozedShelfHeaderIndex, snoozedEnd, ["snoozed"]));
  }
  if (settledShelfHeaderIndex !== null && settledCount > 0) {
    result.push({
      type: "list-settled-shelf",
      key: "list-settled-shelf",
      count: settledCount,
      expanded: input.settledShelfExpanded !== false,
      disabled: shelfDisabled,
    });
    result.push(...section(settledShelfHeaderIndex, threadItems.length, ["settled"]));
  }
  return result.map((entry, index) => {
    if (entry.type !== "list-thread" && entry.type !== "list-pending") return entry;
    const next = result[index + 1];
    const showTrailingDivider =
      next?.type === "list-thread" || (next?.type === "list-pending" && !next.showPendingDivider);
    return showTrailingDivider === entry.showTrailingDivider
      ? entry
      : { ...entry, showTrailingDivider };
  });
}

const sortSettledThreadsReusingLast = createMemoizedSettledThreadSorter<EnvironmentThreadShell>();

export function buildThreadListItems(input: {
  readonly pendingOrder?: PendingThreadOrder | null;
  readonly threads: ReadonlyArray<EnvironmentThreadShell>;
  readonly environmentId: EnvironmentId | null;
  readonly projectRefs?: ReadonlyArray<{
    readonly environmentId: EnvironmentId;
    readonly projectId: ProjectId;
  }> | null;
  readonly delegatedUnderParent?: ReadonlySet<string>;
  readonly searchQuery: string;
  readonly matchedThreadKeys?: ReadonlySet<string>;
  readonly projectTitleByKey?: ReadonlyMap<string, string>;
  readonly environmentLabelById?: ReadonlyMap<EnvironmentId, string>;
  readonly settledLimit?: number;
  readonly now: string;
  readonly workingShelfEnabled?: boolean;
  readonly workingShelfExpanded?: boolean;
  readonly projectFolders?: ThreadListProjectFolders | null;
  readonly isWorking?: (thread: EnvironmentThreadShell) => boolean;
  readonly inboxReturnAt?: (thread: EnvironmentThreadShell) => number | undefined;
  readonly snoozedShelfExpanded?: boolean;
  readonly settledShelfExpanded?: boolean;
  readonly selectedThreadKey?: string | null;
  readonly queuedThreadKeys?: ReadonlySet<string>;
  /** Whether the shelf may list a settled row yet; older settled rows load in pages. */
  readonly isListedSettled?: (thread: EnvironmentThreadShell) => boolean;
  /** Settled threads in scope that are not local (older settled threads not loaded). */
  readonly unloadedSettledCount?: number;
  /** Groups toggled away from how their section starts (see threadGroupCollapseKey). */
  readonly toggledGroupKeys?: ReadonlySet<string>;
}): ThreadListLayout {
  const now = input.now;
  const scopedProjectKeys = input.projectRefs
    ? new Set(input.projectRefs.map((ref) => `${ref.environmentId}:${ref.projectId}`))
    : null;
  const projectFolders = input.projectFolders ?? null;
  const workingShelfEnabled = input.workingShelfEnabled === true && projectFolders === null;
  const partition = partitionThreadList({
    threads: input.threads,
    now,
    environmentId: input.environmentId,
    scopedProjectKeys,
    delegatedUnderParent: input.delegatedUnderParent,
    queuedThreadKeys: input.queuedThreadKeys?.size ? input.queuedThreadKeys : undefined,
    workingShelfEnabled,
    sortActiveBySend: projectFolders !== null,
    isWorking: input.isWorking,
    inboxReturnAt: input.inboxReturnAt,
    sortSettled: sortSettledThreadsReusingLast,
  });

  if (foldSearchQuery(input.searchQuery).length > 0) {
    // Searching lists every match by rank across shelves, as the palette and
    // the web sidebar do, then threads listed for their messages in the
    // server's order. Each row keeps its shelf's look.
    const { titleMatches, contentMatches } = searchThreadList(
      filterSearchableThreads(partition.searchableThreads),
      input.searchQuery,
      input.matchedThreadKeys,
      Date.parse(now),
      {
        ...(input.projectTitleByKey === undefined
          ? {}
          : {
              projectTitleOf: (thread) =>
                input.projectTitleByKey?.get(`${thread.environmentId}:${thread.projectId}`) ?? null,
            }),
        ...(input.environmentLabelById === undefined
          ? {}
          : {
              environmentLabelOf: (thread) =>
                input.environmentLabelById?.get(thread.environmentId) ?? null,
            }),
      },
    );
    const contentOnlyThreadKeys = new Set(
      contentMatches.map((thread) =>
        threadSearchMatchKey({ environmentId: thread.environmentId, threadId: thread.id }),
      ),
    );
    const slim = new Set([...partition.snoozedThreads, ...partition.settledThreads]);
    const snoozedThreads = new Set(partition.snoozedThreads);
    const pinnedThreads = new Set(partition.pinnedThreads);
    const results = [...titleMatches, ...contentMatches];
    return {
      items: results.map((thread, index) => ({
        thread,
        variant: slim.has(thread) ? "slim" : "card",
        snoozed: snoozedThreads.has(thread),
        pinned: pinnedThreads.has(thread),
        wokeAt: slim.has(thread) ? null : resolveThreadListWokeAt(thread, { now }),
        isLast: index === results.length - 1,
      })),
      hiddenSettledCount: 0,
      listedSettledThreads: [],
      workingCount: 0,
      workingShelfHeaderIndex: null,
      snoozedCount: 0,
      snoozedShelfHeaderIndex: null,
      settledCount: 0,
      settledShelfHeaderIndex: null,
      nextSnoozeWakeAt: partition.nextSnoozeWakeAt,
      contentOnlyThreadKeys,
    };
  }

  // Fork: the shared partition places every section in conversation order; manual placement is
  // not offered. Thread group members still list together.
  const orderedPinned = partition.pinnedThreads;
  const orderedActive = partition.activeThreads;
  const selectedThreadKey = input.selectedThreadKey ?? null;
  const shelves = deriveThreadListShelves({
    workingThreads: partition.workingThreads,
    snoozedThreads: partition.snoozedThreads,
    settledThreads: partition.settledThreads,
    workingShelfExpanded: input.workingShelfExpanded === true,
    snoozedShelfExpanded: input.snoozedShelfExpanded === true,
    settledShelfExpanded: input.settledShelfExpanded !== false,
    workingRouteThreadKey: selectedThreadKey,
    parkedRouteThreadKey: selectedThreadKey,
    settledLimit: input.settledLimit ?? Number.POSITIVE_INFINITY,
    isListedSettled: input.isListedSettled,
    unloadedSettledCount: input.unloadedSettledCount,
  });

  const items: ThreadListItem[] = [];
  const groupHeadings: ThreadListGroupHeadingPlacement[] = [];
  const groupIcons = threadGroupIcons(input.threads);
  const push = (
    section: ThreadListSection,
    listed: ReadonlyArray<EnvironmentThreadShell>,
    shape: Pick<ThreadListItem, "variant" | "snoozed" | "pinned">,
    loaded: ReadonlyArray<EnvironmentThreadShell> | null = listed,
  ) => {
    // A closed shelf keeps only the open thread. Its group cannot expand until the shelf opens.
    const grouped =
      loaded === null || shape.variant === "folder"
        ? { threads: listed, outlines: null, headings: [], ends: null, activeIds: null }
        : layoutThreadGroupSection({
            threads: listed,
            groupIcons,
            loaded,
            section,
            startIndex: items.length,
            toggledGroupKeys: input.toggledGroupKeys,
            selectedThreadKey,
          });
    groupHeadings.push(...grouped.headings);
    for (const thread of grouped.threads) {
      items.push({
        thread,
        outline: grouped.outlines?.get(thread),
        ...(grouped.ends?.has(thread) ? { groupEnd: true } : {}),
        ...(thread.group && grouped.activeIds?.has(thread.group.id) ? { groupActive: true } : {}),
        ...shape,
        // A pinned group brings its unpinned members into Pinned.
        pinned: shape.pinned && thread.pinnedAt != null,
        wokeAt: shape.variant !== "slim" ? resolveThreadListWokeAt(thread, { now }) : null,
        isLast: false,
      });
    }
  };
  push("pinned", orderedPinned, { variant: "card", snoozed: false, pinned: true });
  const builtFolders =
    projectFolders === null
      ? null
      : buildProjectFolderSections({
          projectFolders,
          activeThreads: orderedActive,
          startIndex: items.length,
          selectedThreadKey,
        });
  if (builtFolders) {
    push("active", builtFolders.visibleThreads, {
      variant: "folder",
      snoozed: false,
      pinned: false,
    });
  } else {
    push("active", orderedActive, { variant: "card", snoozed: false, pinned: false });
  }
  const workingShelfHeaderIndex = shelves.workingCount > 0 ? items.length : null;
  push(
    "working",
    shelves.visibleWorkingThreads,
    { variant: "card", snoozed: false, pinned: false },
    input.workingShelfExpanded ? partition.workingThreads : null,
  );
  const snoozedShelfHeaderIndex = shelves.snoozedCount > 0 ? items.length : null;
  push(
    "snoozed",
    shelves.visibleSnoozedThreads,
    { variant: "slim", snoozed: true, pinned: false },
    input.snoozedShelfExpanded ? partition.snoozedThreads : null,
  );
  const settledShelfHeaderIndex = shelves.settledCount > 0 ? items.length : null;
  push(
    "settled",
    shelves.renderedSettledThreads,
    { variant: "slim", snoozed: false, pinned: false },
    input.settledShelfExpanded !== false ? partition.settledThreads : null,
  );
  const last = items.at(-1);
  if (last) {
    items[items.length - 1] = { ...last, isLast: true };
  }
  return {
    items,
    projectFolders: builtFolders?.folders ?? null,
    hiddenSettledCount: shelves.hiddenSettledCount,
    listedSettledThreads: shelves.listedSettledThreads,
    workingCount: shelves.workingCount,
    workingShelfHeaderIndex,
    snoozedCount: shelves.snoozedCount,
    snoozedShelfHeaderIndex,
    settledCount: shelves.settledCount,
    settledShelfHeaderIndex,
    nextSnoozeWakeAt: partition.nextSnoozeWakeAt,
    contentOnlyThreadKeys: new Set<string>(),
    groupHeadings,
  };
}
