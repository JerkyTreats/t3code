import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import {
  hostRequestObservedLabel,
  verifiedHostRequestCode,
  type HostRequestDecision,
} from "@t3tools/client-runtime/relay";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import type { RelayHostRequest } from "@t3tools/contracts/relay";
import { MonitorSmartphoneIcon } from "lucide-react";
import { T, useGT, useMessages, Var } from "gt-react";
import { useState } from "react";

import {
  decideManagedRelayHostRequestCommand,
  useManagedRelayHostRequests,
} from "../../cloud/managedRelayState";
import { relayFailureReason } from "../../cloud/relayFailureReason";
import { useNowMinute } from "../../hooks/useNowMinute";
import { useAtomCommand } from "../../state/use-atom-command";
import { formatRelativeTimeLabel } from "@t3tools/client-runtime/relative-time";
import { ClerkUserProfileRow } from "../clerk/ClerkUserProfilePage";
import { Button } from "../ui/button";
import { toastManager } from "../ui/toast";

function useHostRequestDecision(accountId: string | null) {
  const gt = useGT();
  const m = useMessages();
  const decide = useAtomCommand(decideManagedRelayHostRequestCommand, { reportFailure: false });
  const [busy, setBusy] = useState(false);

  const run = async (request: RelayHostRequest, decision: HostRequestDecision) => {
    if (!accountId || busy) return;
    setBusy(true);
    const result = await decide({ accountId, request, decision });
    setBusy(false);
    if (result._tag === "Success" || isAtomCommandInterrupted(result)) return;
    const cause = squashAtomCommandFailure(result);
    toastManager.add({
      type: "error",
      title: decision === "approve" ? gt`Could not add machine` : gt`Could not reject machine`,
      description:
        relayFailureReason(cause, m) ?? thrownErrorMessage(cause, m) ?? gt`Try again in a moment.`,
    });
  };

  return { busy, run };
}

function HostRequestDetails({ request }: { readonly request: RelayHostRequest }) {
  const observed = hostRequestObservedLabel(request);
  const { platform, arch } = request.reported;
  return (
    <>
      <p>
        <T>
          Reported: <Var>{platform}</Var> <Var>{arch}</Var>, T3 Code{" "}
          <Var>{request.reported.version}</Var>
        </T>
      </p>
      {observed ? (
        <p>
          <T>
            Seen from <Var>{observed}</Var>
          </T>
        </p>
      ) : null}
    </>
  );
}

export function T3ConnectHostRequests() {
  const m = useMessages();
  const now = Date.parse(`${useNowMinute()}:00.000Z`);
  const requests = useManagedRelayHostRequests();
  const { busy, run } = useHostRequestDecision(requests.accountId);
  const list = requests.data ?? [];
  if (list.length === 0 && !requests.error) return null;
  return (
    <section className="border-t py-4" aria-labelledby="t3-connect-host-requests">
      <h3 id="t3-connect-host-requests" className="text-sm font-medium text-foreground">
        <T>Machines waiting to join</T>
      </h3>
      {requests.error ? (
        <div className="mt-2 flex items-start justify-between gap-4 text-xs" role="alert">
          <p className="min-w-0 text-destructive-foreground">{requests.error}</p>
          <Button type="button" size="sm" variant="outline" onClick={requests.refresh}>
            <T>Retry</T>
          </Button>
        </div>
      ) : null}
      <ul className="mt-2">
        {list.map((request) => {
          const code = verifiedHostRequestCode(request);
          const { hostName } = request.reported;
          return (
            <ClerkUserProfileRow
              key={request.requestId}
              icon={<MonitorSmartphoneIcon className="size-4" />}
            >
              <div className="flex items-start gap-4">
                <div className="min-w-0 flex-1 text-xs leading-4.5 text-muted-foreground">
                  <h4 className="truncate text-sm font-medium text-foreground">{hostName}</h4>
                  <div className="mt-1">
                    <HostRequestDetails request={request} />
                  </div>
                  <p>
                    <T>
                      Requested <Var>{formatRelativeTimeLabel(request.createdAt, m, now)}</Var>
                    </T>
                  </p>
                </div>
                <div className="flex shrink-0 gap-2">
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={busy}
                    onClick={() => void run(request, "reject")}
                  >
                    <T>Reject</T>
                  </Button>
                  {request.status === "pending" && code ? (
                    <Button size="sm" disabled={busy} onClick={() => void run(request, "approve")}>
                      <T>Add machine</T>
                    </Button>
                  ) : null}
                </div>
              </div>
              {code ? (
                <p className="mt-2 font-mono text-sm text-foreground">{code}</p>
              ) : (
                <p className="mt-2 text-xs text-destructive-foreground" role="alert">
                  <T>This request's key does not match. Reject it.</T>
                </p>
              )}
              {code ? (
                <p className="text-xs text-muted-foreground" role="status">
                  {request.status === "pending" ? (
                    <T>Add it only if the machine shows this code.</T>
                  ) : (
                    <T>Waiting for the machine to connect</T>
                  )}
                </p>
              ) : null}
            </ClerkUserProfileRow>
          );
        })}
      </ul>
    </section>
  );
}
