import { selectGlobalRulesPendingReload } from "@t3tools/client-runtime/state/threads";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { useGT } from "gt-react";
import { RefreshCwIcon } from "lucide-react";

import { useThreadStructureValue } from "../state/entities";
import { ThreadStatusLine } from "../components/chat/ThreadStatusLine";

export function GlobalRulesPendingReloadLine(props: {
  readonly threadRef: ScopedThreadRef | null;
  readonly onOpenSettings: () => void;
}) {
  const gt = useGT();
  const pendingReload = useThreadStructureValue(props.threadRef, selectGlobalRulesPendingReload);
  if (!pendingReload) return null;
  return (
    <ThreadStatusLine
      icon={<RefreshCwIcon />}
      label={gt`Global rules pending reload (session held by background work)`}
      actionLabel={gt`Settings`}
      onAction={props.onOpenSettings}
    />
  );
}
