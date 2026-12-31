import "~/index.css";

import { EnvironmentId, ProjectId, RunId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { RegistryProvider } from "@effect/atom-react";
import type { ComponentProps } from "react";
import { expect, it, vi } from "vite-plus/test";

import { render } from "../../test/render";
import { DEFAULT_SIDEBAR_ROW_LAYOUT } from "../components/sidebar/sidebarRowLayout";
import { SidebarThreadRow } from "../components/sidebar/SidebarThreadRow";
import { SharedTooltipProvider } from "../components/ui/shared-tooltip";
import { environmentShell } from "../state/shell";
import { makeThreadFixture } from "../test-fixtures";
import type { Project, Thread } from "../types";

const environmentId = EnvironmentId.make("environment-test");
const visitedAt = "2026-01-01T00:00:00.000Z";

const project = (id: string, isScratch: boolean): Project => ({
  id: ProjectId.make(id),
  environmentId,
  title: id,
  workspaceRoot: `/workspace/${id}`,
  repositoryIdentity: null,
  defaultModelSelection: null,
  createdAt: visitedAt,
  updatedAt: visitedAt,
  scripts: [],
  ...(isScratch ? { isScratch: true } : {}),
});
const agentProject = project("scratch", true);
const plainProject = project("plain", false);

const threadIn = (parent: Project, change: Partial<Thread> = {}) =>
  makeThreadFixture({
    environmentId,
    id: ThreadId.make(`thread-${parent.id}`),
    projectId: parent.id,
    title: `Thread in ${parent.id}`,
    lastVisitedAt: visitedAt,
    runtime: null,
    ...change,
  });

const noop = () => {};

function Row(
  props: Pick<ComponentProps<typeof SidebarThreadRow>, "thread" | "isActive"> & {
    readonly project: Project;
  },
) {
  return (
    <SidebarThreadRow
      {...props}
      variant="card"
      layout={DEFAULT_SIDEBAR_ROW_LAYOUT}
      variantAction="settle"
      settlementSupported
      snoozeSupported
      pinningSupported
      multiplePullRequestsSupported={false}
      isPinned={false}
      dropVerb={null}
      dragOverPinned={false}
      sweepAction={null}
      snoozedUntil={null}
      wokeAt={null}
      isRouteThread={false}
      readOpensPullRequestsInRightPanel={() => false}
      jumpLabel={null}
      environmentLabel={null}
      environmentMachine="server"
      projectDisplayName={props.project.title}
      providerEntryByInstanceId={new Map()}
      timestampFormat="locale"
      onThreadClick={noop}
      onThreadActivate={noop}
      onStartRename={noop}
      onRenameTitleChange={noop}
      onCommitRename={noop}
      onCancelRename={noop}
      isRenaming={false}
      renamingTitle=""
      onContextMenu={noop}
      onSettle={noop}
      onActionSweepStart={noop}
      onUnsettle={noop}
      onSnooze={noop}
      onUnsnooze={noop}
      onUnpin={noop}
      onAcknowledgeWoke={noop}
    />
  );
}

const list = (agent: Thread, isActive: boolean) => (
  <RegistryProvider initialValues={[[environmentShell.statusAtom(environmentId), "live"]]}>
    <SharedTooltipProvider>
      <ul data-app-sidebar="">
        <Row thread={agent} project={agentProject} isActive={isActive} />
        <Row thread={threadIn(plainProject)} project={plainProject} isActive={isActive} />
      </ul>
    </SharedTooltipProvider>
  </RegistryProvider>
);

it("gives an agent its face and tint, moves it once for a result, and leaves project rows alone", async () => {
  const animate = vi.spyOn(Element.prototype, "animate");
  using _animate = animate;
  const facesMoved = () =>
    animate.mock.contexts.filter((element) => (element as Element).matches("[data-agent-face]"))
      .length;

  await using screen = await render(list(threadIn(agentProject), false));
  const row = (id: string) =>
    screen.container.querySelector<HTMLElement>(`[data-sidebar-row$="thread-${id}"]`)!;
  const background = (id: string) => getComputedStyle(row(id)).backgroundColor;
  const face = () =>
    row("scratch").querySelector("[data-agent-face]")?.getAttribute("data-agent-face");

  expect(face()).toBe("neutral");
  expect(row("plain").querySelector("[data-agent-face]")).toBeNull();
  // At rest an agent's row has no background of its own.
  expect(background("scratch")).toBe(background("plain"));

  const finished = threadIn(agentProject, {
    latestRun: {
      runId: RunId.make("run-1"),
      status: "completed",
      requestedAt: visitedAt,
      startedAt: visitedAt,
      completedAt: "2026-01-01T00:01:00.000Z",
    } as NonNullable<Thread["latestRun"]>,
  });
  await screen.rerender(list(finished, true));
  expect(face()).toBe("happy");
  await vi.waitFor(() => expect(facesMoved()).toBe(1));
  await screen.rerender(list({ ...finished, title: "Renamed" }, true));
  expect(facesMoved()).toBe(1);

  const plain = document.createElement("i");
  plain.style.backgroundColor = "var(--contrast-sidebar-row-active)";
  row("plain").closest("ul")!.append(plain);
  expect(background("plain")).toBe(getComputedStyle(plain).backgroundColor);
  expect(background("scratch")).not.toBe(background("plain"));
  plain.remove();
});
