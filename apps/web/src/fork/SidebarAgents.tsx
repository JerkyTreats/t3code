import { useAtomSet } from "@effect/atom-react";
import type { ScopedProjectRef, ScopedThreadRef } from "@t3tools/contracts/environment";
import * as Atom from "effect/reactivity/Atom";
import { T } from "gt-react";
import { lazy, Suspense, useEffect, useState } from "react";

import type { SidebarProjectSnapshot } from "../sidebarProjectGrouping";

const AgentsDialog = lazy(() => import("./AgentsDialog"));
export const agentsActionAtom = Atom.make<{ readonly open: () => void } | null>(null).pipe(
  Atom.keepAlive,
);

export interface SidebarAgentsProps {
  readonly groups: readonly SidebarProjectSnapshot[];
  readonly viewed: ScopedProjectRef | null | undefined;
  readonly thread: ScopedThreadRef | null;
  readonly onOpenHome: (ref: ScopedThreadRef) => void;
}

export function SidebarAgents(props: SidebarAgentsProps) {
  const [open, setOpen] = useState(false);
  const register = useAtomSet(agentsActionAtom);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- exposes the sidebar's dialog to the palette only while its host is mounted
  useEffect(() => {
    register({ open: () => setOpen(true) });
    return () => register(null);
  }, [register]);
  return (
    <>
      <button
        type="button"
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen(true)}
        className="flex-1 rounded-md px-2 py-1 text-xs font-medium text-sidebar-muted-foreground transition-colors hover:bg-sidebar-row-hover hover:text-sidebar-foreground"
      >
        <T>Agents</T>
      </button>
      {open ? (
        <Suspense fallback={null}>
          <AgentsDialog {...props} onClose={() => setOpen(false)} />
        </Suspense>
      ) : null}
    </>
  );
}
