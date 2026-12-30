import { RegistryContext, useAtomValue } from "@effect/atom-react";
import {
  scopedProjectKey,
  scopeProjectRef,
  scopeThreadRef,
} from "@t3tools/client-runtime/environment";
import {
  canSavePersistentAgent,
  isPersistentAgentHome,
  type PersistentAgentDraft,
} from "@t3tools/client-runtime/state/persistent-agents";
import { isPickableProjectMember } from "@t3tools/client-runtime/state/project-grouping";
import { threadTitleMatchesQuery } from "@t3tools/client-runtime/state/thread-search";
import { threadFamilyRead } from "@t3tools/client-runtime/state/threads";
import type { ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ScopedProjectRef, ScopedThreadRef } from "@t3tools/contracts/environment";
import type { PersistentAgentSummary } from "@t3tools/contracts/persistentAgents";
import { T, useGT, useMessages } from "gt-react";
import { ChevronDownIcon, PencilIcon, PlusIcon, RefreshCwIcon, Trash2Icon } from "lucide-react";
import { type ReactNode, useContext, useEffect, useState } from "react";

import { useOpenThreadFamily } from "../components/ThreadRouteView";
import { Button } from "../components/ui/button";
import {
  Combobox,
  ComboboxEmpty,
  ComboboxItem,
  ComboboxList,
  ComboboxPopup,
  ComboboxSearchInput,
  ComboboxTrigger,
} from "../components/ui/combobox";
import {
  Dialog,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../components/ui/dialog";
import { Input } from "../components/ui/input";
import { Label } from "../components/ui/label";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "../components/ui/select";
import { Switch } from "../components/ui/switch";
import { Textarea } from "../components/ui/textarea";
import { requestConfirmDialog } from "../confirmDialog";
import { useStableCallback } from "../hooks/useStableCallback";
import { useDestinationThreadShells, useQuietThreadShell } from "../state/entities";
import { useThreadSearch } from "../state/queries";
import { useEnvironmentQuery } from "../state/query";
import { serverEnvironment } from "../state/server";
import { useEnvironmentShellStatus } from "../state/shell";
import { environmentThreadShells, threadFamilies } from "../state/threads";
import { textDirection } from "../textDirection";
import type { SidebarAgentsProps } from "./SidebarAgents";

const agents = serverEnvironment.persistentAgents;
type Editor = ReturnType<typeof agents.editor>;
type DialogProps = SidebarAgentsProps & { readonly onClose: () => void };

export default function AgentsDialog({ groups, viewed, thread, onOpenHome, onClose }: DialogProps) {
  const gt = useGT();
  const projects = groups.flatMap((group) =>
    group.memberProjects
      .filter((project) => !project.isScratch && isPickableProjectMember(project))
      .map((project) => {
        const scope = scopeProjectRef(project.environmentId, project.id);
        return {
          scope,
          key: scopedProjectKey(scope),
          label: `${project.title} · ${project.environmentLabel ?? project.environmentId}`,
          path: project.workspaceRoot,
        };
      }),
  );
  // Keep the chosen scope even when a disconnect temporarily removes its project from the sidebar.
  const [selected, setSelected] = useState(() =>
    projects.length === 1
      ? projects[0]
      : projects.find((project) => viewed && project.key === scopedProjectKey(viewed)),
  );
  const current = projects.find((project) => project.key === selected?.key);
  const picker = (
    <Select<string>
      value={current?.key ?? null}
      onValueChange={(key) => setSelected(projects.find((project) => project.key === key))}
    >
      <SelectTrigger aria-label={gt`Project`}>
        <SelectValue placeholder={gt`Choose a project`}>{current?.label}</SelectValue>
      </SelectTrigger>
      <SelectPopup alignItemWithTrigger={false}>
        {projects.map((project) => (
          <SelectItem key={project.key} value={project.key}>
            <span className="block max-w-(--anchor-width) truncate">{project.label}</span>
            <span
              className="block max-w-(--anchor-width) truncate text-xs text-muted-foreground"
              dir="ltr"
            >
              {project.path}
            </span>
          </SelectItem>
        ))}
      </SelectPopup>
    </Select>
  );
  const environmentId = selected?.scope.environmentId ?? null;
  const allowed = useAtomValue(agents.list.permissionAtom(environmentId));
  const denied = useAtomValue(agents.deniedAtom(environmentId));
  const live = useEnvironmentShellStatus(environmentId) === "live";
  if (selected && !denied) {
    return (
      <AgentManager
        key={selected.key}
        scope={selected.scope}
        label={current?.label ?? selected.label}
        online={current !== undefined && allowed && live}
        picker={picker}
        thread={thread}
        onClose={onClose}
        onOpenHome={onOpenHome}
      />
    );
  }
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogPopup>
        <DialogHeader>
          <DialogTitle>
            <T>Agents</T>
          </DialogTitle>
        </DialogHeader>
        <DialogPanel>
          {projects.length === 0 ? <T>Open a project to manage agents.</T> : picker}
          {selected ? (
            <p role="status" className="text-sm text-muted-foreground">
              <T>You don’t have permission to manage agents here.</T>
            </p>
          ) : null}
        </DialogPanel>
      </DialogPopup>
    </Dialog>
  );
}

type ProjectProps = Pick<DialogProps, "thread" | "onClose" | "onOpenHome"> & {
  readonly scope: ScopedProjectRef;
  readonly online: boolean;
  readonly label: string;
  readonly picker: ReactNode;
};

function AgentManager({ scope, thread, label, picker, online, onClose, onOpenHome }: ProjectProps) {
  const registry = useContext(RegistryContext);
  const m = useMessages();
  const [editor] = useState(() => agents.editor(registry, scope, m));
  const { items, loaded, draft, busy, error } = useAtomValue(editor.stateAtom);
  const current = useQuietThreadShell(thread);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- loads summaries only while this project's authorized dialog is mounted
  useEffect(() => {
    if (online && !registry.get(editor.stateAtom).draft) void editor.refresh();
  }, [editor, online, registry]);

  const create = () => {
    const eligible =
      current &&
      isPersistentAgentHome(current, scope) &&
      !items.some((agent) => agent.homeThreadId === current.id);
    editor.create(eligible ? current.id : null);
  };

  return (
    <Dialog
      open
      disablePointerDismissal={draft !== null}
      onOpenChange={(open) => {
        if (open) return;
        if (!draft) onClose();
        else if (!busy) editor.cancel();
      }}
    >
      <DialogPopup showCloseButton={!draft}>
        {draft ? (
          <AgentForm
            scope={scope}
            label={label}
            editor={editor}
            draft={draft}
            items={items}
            busy={busy}
            online={online}
            error={error}
          />
        ) : (
          <>
            <DialogHeader>
              <DialogTitle>
                <T>Agents</T>
              </DialogTitle>
              {picker}
            </DialogHeader>
            <DialogPanel>
              {!online ? (
                <p role="status" className="text-sm text-muted-foreground">
                  <T>Environment unavailable.</T>
                </p>
              ) : error ? (
                <p role="alert" className="text-sm text-destructive">
                  {error}
                </p>
              ) : null}
              {busy ? (
                <p role="status" className="text-sm text-muted-foreground">
                  <T>Loading…</T>
                </p>
              ) : null}
              {online && loaded && items.length === 0 ? (
                <p className="text-sm text-muted-foreground">
                  <T>
                    Choose an existing thread as an agent’s home. Its instructions and memory
                    survive a conversation reset.
                  </T>
                </p>
              ) : null}
              <div className="space-y-1">
                {items.map((agent) => (
                  <AgentRow
                    key={agent.id}
                    scope={scope}
                    agent={agent}
                    busy={busy || !online}
                    onEdit={() => void editor.edit(agent.id)}
                    onOpen={(ref) => {
                      onClose();
                      onOpenHome(ref);
                    }}
                  />
                ))}
              </div>
            </DialogPanel>
            <DialogFooter>
              <Button
                variant="ghost-muted"
                disabled={busy || !online}
                onClick={() => void editor.refresh()}
              >
                <RefreshCwIcon />
                <T>Refresh</T>
              </Button>
              <Button disabled={busy || !online || !loaded} onClick={create}>
                <PlusIcon />
                <T>New agent</T>
              </Button>
            </DialogFooter>
          </>
        )}
      </DialogPopup>
    </Dialog>
  );
}

function AgentRow({
  scope,
  agent,
  busy,
  onEdit,
  onOpen,
}: {
  readonly scope: ScopedProjectRef;
  readonly agent: PersistentAgentSummary;
  readonly busy: boolean;
  readonly onEdit: () => void;
  readonly onOpen: (ref: ScopedThreadRef) => void;
}) {
  const gt = useGT();
  const registry = useContext(RegistryContext);
  const ref = scopeThreadRef(scope.environmentId, agent.homeThreadId);
  const shell = useQuietThreadShell(ref);
  const home = shell && isPersistentAgentHome(shell, scope) ? shell : null;
  const [lookup, setLookup] = useState<"checking" | "failed" | "unavailable" | null>(null);
  const openIfCurrent = useStableCallback((target: ScopedThreadRef) => {
    if (!busy && target.threadId === agent.homeThreadId) onOpen(target);
  });
  // Older settled homes can be absent from the shell. Only fetch the requested row.
  const open = async (button: HTMLButtonElement) => {
    if (home) {
      onOpen(ref);
      return;
    }
    setLookup("checking");
    const result = await threadFamilies.readWithFamily(
      registry,
      ref.environmentId,
      ref.threadId,
      (): "available" | "failed" | "unavailable" => {
        const family = registry.get(threadFamilies.familyAtom(ref.environmentId, ref.threadId));
        if (threadFamilyRead(family) !== "settled") return "failed";
        const row = registry.get(environmentThreadShells.threadShellAtom(ref));
        return row && isPersistentAgentHome(row, scope) ? "available" : "unavailable";
      },
    );
    if (!button.isConnected) return;
    setLookup(result === "available" ? null : result);
    if (result === "available") openIfCurrent(ref);
  };
  return (
    <div className="flex min-w-0 items-center gap-1">
      <button
        type="button"
        className="min-w-0 flex-1 rounded-lg px-2 py-1.5 text-start text-sm enabled:hover:bg-accent disabled:cursor-default"
        disabled={busy || lookup === "checking" || (shell !== null && !home)}
        onClick={(event) => void open(event.currentTarget)}
      >
        <span className="block truncate font-medium">{agent.name}</span>
        <span
          className="block truncate text-xs text-muted-foreground"
          dir={textDirection(home?.title ?? "")}
        >
          {home
            ? home.title || gt`Untitled thread`
            : shell || lookup === "unavailable"
              ? gt`Home thread unavailable`
              : lookup === "checking"
                ? gt`Checking home thread…`
                : lookup === "failed"
                  ? gt`Could not check home thread. Try again.`
                  : gt`Open home thread`}
        </span>
      </button>
      <Button
        variant="ghost-muted"
        size="icon"
        aria-label={gt`Edit ${{ name: agent.name }}`}
        disabled={busy}
        onClick={onEdit}
      >
        <PencilIcon />
      </Button>
    </div>
  );
}

function AgentForm({
  scope,
  label,
  editor,
  draft,
  items,
  busy,
  online,
  error,
}: {
  readonly scope: ScopedProjectRef;
  readonly label: string;
  readonly editor: Editor;
  readonly draft: PersistentAgentDraft;
  readonly items: readonly PersistentAgentSummary[];
  readonly busy: boolean;
  readonly online: boolean;
  readonly error: string | null;
}) {
  const gt = useGT();
  const registry = useContext(RegistryContext);
  const disabled = busy || !online;
  const ref = draft.homeThreadId ? scopeThreadRef(scope.environmentId, draft.homeThreadId) : null;
  const home = useQuietThreadShell(ref);
  useOpenThreadFamily(online ? ref : null, home === null);
  const family = useEnvironmentQuery(
    online && ref && !home ? threadFamilies.familyAtom(ref.environmentId, ref.threadId) : null,
  );
  const existing = draft.existing;
  const occupied = new Set(
    items.filter((agent) => agent.id !== existing?.id).map((agent) => agent.homeThreadId),
  );
  const available =
    home && isPersistentAgentHome(home, scope) && !occupied.has(home.id) ? home : null;
  const remove = async () => {
    if (!existing) return;
    const warning = gt`Delete this agent? Its home and delegated threads will stop using its instructions and memory. Thread history stays, and providers may retain earlier context.`;
    const confirmed =
      (await requestConfirmDialog(warning, { variant: "destructive" })) ?? window.confirm(warning);
    if (confirmed) await editor.remove(existing);
  };
  return (
    <>
      <DialogHeader>
        <DialogTitle>{existing ? <T>Edit agent</T> : <T>New agent</T>}</DialogTitle>
        <p className="truncate text-sm text-muted-foreground">{label}</p>
        {!online ? (
          <p role="status" className="text-sm text-muted-foreground">
            <T>Environment unavailable. Reconnect to save your edits.</T>
          </p>
        ) : null}
      </DialogHeader>
      <DialogPanel>
        <div className="space-y-1.5">
          <Label htmlFor="agent-name">
            <T>Name</T>
          </Label>
          <Input
            id="agent-name"
            disabled={disabled}
            maxLength={80}
            value={draft.name}
            onChange={(event) => editor.update({ name: event.target.value })}
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="agent-home">
            <T>Home thread</T>
          </Label>
          <HomePicker
            scope={scope}
            occupied={occupied}
            id={available?.id ?? null}
            label={
              available
                ? available.title || gt`Untitled thread`
                : family.isPending
                  ? gt`Checking home thread…`
                  : gt`Choose a thread`
            }
            disabled={disabled}
            onSelect={(homeThreadId) => editor.update({ homeThreadId })}
          />
          {ref && family.error ? (
            <div role="alert" className="flex items-center gap-2 text-xs text-destructive">
              <T>Could not check home thread.</T>
              <Button
                size="xs"
                variant="outline"
                disabled={disabled}
                onClick={() => threadFamilies.refresh(registry, ref.environmentId, ref.threadId)}
              >
                <T>Retry</T>
              </Button>
            </div>
          ) : online && ref && !available && !family.isPending ? (
            <p role="status" className="text-xs text-warning-foreground">
              <T>
                Home thread unavailable. Choose another thread in this project to relink the agent.
              </T>
            </p>
          ) : null}
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="agent-instructions">
            <T>Instructions</T>
          </Label>
          <Textarea
            id="agent-instructions"
            disabled={disabled}
            rows={3}
            placeholder={gt`How should this agent work?`}
            value={draft.instructions}
            onChange={(event) => editor.update({ instructions: event.target.value })}
          />
        </div>
        <div className="space-y-1.5">
          <div className="flex items-center justify-between">
            <Label htmlFor="agent-memory">
              <T>Memory</T>
            </Label>
            <Button
              variant="ghost-muted"
              size="xs"
              disabled={disabled || !draft.memory}
              onClick={() => editor.update({ memory: "" })}
            >
              <T>Clear memory</T>
            </Button>
          </div>
          <Textarea
            id="agent-memory"
            disabled={disabled}
            rows={3}
            placeholder={gt`What should this agent remember?`}
            value={draft.memory}
            onChange={(event) => editor.update({ memory: event.target.value })}
          />
          <p className="text-xs text-muted-foreground">
            <T>
              Saved changes apply on the next turn. Clearing memory leaves earlier provider history
              intact.
            </T>
          </p>
        </div>
        <div className="flex items-start justify-between gap-4">
          <div className="space-y-1">
            <Label htmlFor="agent-delegation">
              <T>Allow delegation</T>
            </Label>
            <p className="text-xs text-muted-foreground">
              <T>
                Other agents in this project can delegate work to this agent. Delegated threads
                receive its instructions and memory.
              </T>
            </p>
          </div>
          <Switch
            id="agent-delegation"
            aria-label={gt`Allow delegation`}
            disabled={disabled}
            checked={draft.allowDelegation}
            onCheckedChange={(allowDelegation) => editor.update({ allowDelegation })}
          />
        </div>
        {error ? (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        ) : null}
      </DialogPanel>
      <DialogFooter>
        {existing ? (
          <div className="sm:me-auto">
            <Button disabled={disabled} variant="ghost-destructive" onClick={() => void remove()}>
              <Trash2Icon />
              <T>Delete agent</T>
            </Button>
          </div>
        ) : null}
        <Button variant="outline" disabled={busy} onClick={editor.cancel}>
          <T>Cancel</T>
        </Button>
        <Button
          disabled={disabled || !canSavePersistentAgent(draft, available !== null)}
          onClick={() => void editor.save()}
        >
          <T>Save</T>
        </Button>
      </DialogFooter>
    </>
  );
}

function HomePicker({
  scope,
  occupied,
  id,
  label,
  disabled,
  onSelect,
}: {
  readonly scope: ScopedProjectRef;
  readonly occupied: ReadonlySet<ThreadId>;
  readonly id: ThreadId | null;
  readonly label: string;
  readonly disabled: boolean;
  readonly onSelect: (id: ThreadId) => void;
}) {
  const gt = useGT();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const { environmentId, projectId } = scope;
  const search = useThreadSearch(open && !disabled ? [environmentId] : [], query, {
    titlesOnly: true,
    projectIdsByEnvironment: { [environmentId]: [projectId] },
  });
  const threads = useDestinationThreadShells(open && !disabled);
  const rows = threads
    .filter(
      (thread) =>
        isPersistentAgentHome(thread, scope) &&
        !occupied.has(thread.id) &&
        threadTitleMatchesQuery(thread.title, query),
    )
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  const ids = rows.map((thread) => thread.id);
  return (
    <Combobox
      items={ids}
      filteredItems={ids}
      filter={null}
      autoHighlight
      open={open && !disabled}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) setQuery("");
      }}
      value={id}
      onValueChange={(next) => {
        if (next) onSelect(next);
      }}
    >
      <ComboboxTrigger
        id="agent-home"
        disabled={disabled}
        render={<Button variant="outline" />}
        className="w-full"
      >
        <span className="min-w-0 flex-1 truncate text-start" dir={textDirection(label)}>
          {label}
        </span>
        <ChevronDownIcon />
      </ComboboxTrigger>
      <ComboboxPopup>
        <ComboboxSearchInput
          placeholder={gt`Search threads`}
          value={query}
          pending={search.isPending}
          onChange={(event) => setQuery(event.target.value)}
        />
        <ComboboxEmpty>
          {search.failed ? (
            <T>Could not search older threads.</T>
          ) : (
            <T>No available threads found.</T>
          )}
        </ComboboxEmpty>
        <ComboboxList scrollAreaClassName="max-h-64">
          {rows.map((row, index) => (
            <ComboboxItem key={row.id} index={index} value={row.id}>
              <span className="block truncate" dir={textDirection(row.title)}>
                {row.title || gt`Untitled thread`}
              </span>
            </ComboboxItem>
          ))}
        </ComboboxList>
      </ComboboxPopup>
    </Combobox>
  );
}
