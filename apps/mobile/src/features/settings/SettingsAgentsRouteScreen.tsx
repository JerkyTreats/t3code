import { RegistryContext, useAtomValue } from "@effect/atom-react";
import { useIsFocused, useNavigation, usePreventRemove } from "@react-navigation/native";
import {
  canSavePersistentAgent,
  isPersistentAgentHome,
  type PersistentAgentDraft,
} from "@t3tools/client-runtime/state/persistent-agents";
import { isPickableProjectMember } from "@t3tools/client-runtime/state/project-grouping";
import { isScratchProject } from "@t3tools/client-runtime/state/projects";
import { threadTitleMatchesQuery } from "@t3tools/client-runtime/state/thread-search";
import type { ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ScopedProjectRef } from "@t3tools/contracts/environment";
import type { PersistentAgentSummary } from "@t3tools/contracts/persistentAgents";
import { T, useGT, useMessages } from "gt-react-native";
import { useContext, useEffect, useState, type ReactNode } from "react";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppText as Text } from "../../components/ui/AppText";
import * as Dialog from "../../components/ui/Dialog";
import { ListActionRow } from "../../components/ui/ListActionRow";
import { ListChoiceRow } from "../../components/ui/ListChoiceRow";
import { ListInputRow } from "../../components/ui/ListInputRow";
import { ListRow } from "../../components/ui/ListRow";
import { ScreenScrollView } from "../../components/ui/ScreenScrollView";
import { scopedProjectKey } from "../../lib/scopedEntities";
import { useDestinationThreadShells, useQuietThreadShell } from "../../state/entities";
import { useThreadSearch } from "../../state/queries";
import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { useEnvironmentShellReadiness } from "../../state/shell";
import { threadFamilies } from "../../state/threads";
import { useSelectWorkspaceDetail } from "../layout/workspace/useSelectWorkspaceDetail";
import { agentEditorAccess, agentEditorExit } from "./agent-editor-state";
import { useSettingsEnvironmentMenu } from "./components/SettingsEnvironmentFilterHeader";
import { SettingsScreen } from "./components/SettingsScreen";
import { SettingsSection } from "./components/SettingsSection";
import { SettingsSwitchRow } from "./components/SettingsSwitchRow";
import { useSettingsEnvironmentFilter } from "./settings-environment-filter";

const agents = serverEnvironment.persistentAgents;
type Editor = ReturnType<typeof agents.editor>;

type Checkout = {
  readonly scope: ScopedProjectRef;
  readonly label: string;
  readonly path: string;
};

export function SettingsAgentsRouteScreen() {
  const gt = useGT();
  const { selectedProjectKey, projectGroups, selectedTargets, availableTargets } =
    useSettingsEnvironmentFilter();
  const group = projectGroups.find((entry) => entry.key === selectedProjectKey);
  const checkouts =
    group?.members.flatMap(({ project }) => {
      const target = selectedTargets.find((entry) => entry.environmentId === project.environmentId);
      if (
        !target ||
        !isPickableProjectMember(project) ||
        isScratchProject(project, target.serverConfig.scratchWorkspaceRoot)
      ) {
        return [];
      }
      return [
        {
          scope: { environmentId: project.environmentId, projectId: project.id },
          label: target.label,
          path: project.workspaceRoot,
        },
      ];
    }) ?? [];
  // Keep the exact checkout even when a disconnect removes it from the filter.
  const [selected, setSelected] = useState<Checkout | null>(() =>
    checkouts.length === 1 ? checkouts[0]! : null,
  );
  const environmentId = selected?.scope.environmentId ?? null;
  const focused = useIsFocused();
  const { synced } = useEnvironmentShellReadiness(environmentId);
  const allowed = useAtomValue(agents.list.permissionAtom(environmentId));
  const denied = useAtomValue(agents.deniedAtom(environmentId));
  if (selected) {
    const change = () => setSelected(null);
    const access = agentEditorAccess(selected.scope, availableTargets, {
      focused,
      synced,
      allowed,
      denied,
    });
    if (!access) {
      return (
        <AgentPage checkout={selected} onChange={change}>
          <Text className="px-2 text-base text-foreground-muted">
            <T>This connection cannot manage agents.</T>
          </Text>
        </AgentPage>
      );
    }
    return (
      <ProjectAgents key={access.key} checkout={selected} ready={access.ready} onChange={change} />
    );
  }

  return (
    <AgentPage subtitle={group?.label ?? null}>
      {!group ? (
        <Text className="px-2 text-base text-foreground-muted">
          <T>Choose a project with the filter above to manage its agents.</T>
        </Text>
      ) : checkouts.length === 0 ? (
        <Text className="px-2 text-base text-foreground-muted">
          <T>Choose a project with a connected checkout.</T>
        </Text>
      ) : (
        <SettingsSection separated title={gt`Choose a checkout`}>
          {checkouts.map((checkout) => (
            <ListRow
              key={scopedProjectKey(checkout.scope.environmentId, checkout.scope.projectId)}
              label={checkout.label}
              description={checkout.path}
              onPress={() => setSelected(checkout)}
            />
          ))}
        </SettingsSection>
      )}
    </AgentPage>
  );
}

function AgentPage(props: {
  readonly checkout?: Checkout;
  readonly subtitle?: string | null;
  readonly guardBack?: boolean;
  readonly onChange?: () => void;
  readonly children: ReactNode;
}) {
  const gt = useGT();
  const menu = useSettingsEnvironmentMenu();
  const insets = useSafeAreaInsets();
  return (
    <SettingsScreen
      title={gt`Agents`}
      subtitle={props.checkout?.label ?? props.subtitle ?? null}
      guardBack={props.guardBack ?? false}
      menus={props.checkout ? [] : [menu]}
    >
      <ScreenScrollView
        contentInsetAdjustmentBehavior="automatic"
        keyboardShouldPersistTaps="handled"
        automaticallyAdjustKeyboardInsets
        className="flex-1"
        contentContainerClassName="gap-6 px-5 pt-4"
        contentContainerStyle={{ paddingBottom: Math.max(insets.bottom, 18) + 18 }}
      >
        {props.checkout && props.onChange ? (
          <SettingsSection>
            <ListRow
              label={gt`Change checkout`}
              description={props.checkout.path}
              onPress={props.onChange}
            />
          </SettingsSection>
        ) : null}
        {props.children}
      </ScreenScrollView>
    </SettingsScreen>
  );
}

function ProjectAgents(props: {
  readonly checkout: Checkout;
  readonly ready: boolean;
  readonly onChange: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const navigation = useNavigation();
  const scope = props.checkout.scope;
  const { ready } = props;
  const registry = useContext(RegistryContext);
  const [editor] = useState(() => agents.editor(registry, scope, m));
  const { items, draft, busy, error, loaded } = useAtomValue(editor.stateAtom);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- fetch summaries only when opening or returning to a live list
  useEffect(() => {
    if (ready && !registry.get(editor.stateAtom).draft) void editor.refresh();
  }, [editor, ready, registry]);

  const exit = agentEditorExit({ draft, busy });
  const discard = (leave?: () => void) => {
    if (exit === "leave") return leave ? leave() : editor.cancel();
    if (exit === "wait") return;
    void Dialog.confirm({
      title: gt`Discard changes?`,
      message: gt`Your unsaved changes will be lost.`,
      cancelText: gt`Keep editing`,
      confirmText: gt`Discard changes`,
      destructive: true,
      onConfirm: () => {
        editor.cancel();
        leave?.();
      },
    });
  };
  usePreventRemove(exit !== "leave", ({ data }) => discard(() => navigation.dispatch(data.action)));

  return (
    <AgentPage
      checkout={props.checkout}
      guardBack={exit !== "leave"}
      onChange={() => discard(props.onChange)}
    >
      {!ready ? (
        <Text className="px-2 text-base text-foreground-muted">
          <T>Waiting for the environment to sync.</T>
        </Text>
      ) : draft ? (
        <AgentForm
          editor={editor}
          draft={draft}
          items={items}
          scope={scope}
          busy={busy}
          error={error}
          onCancel={() => discard()}
        />
      ) : (
        <>
          <SettingsSection separated problem={error ?? undefined}>
            <ListActionRow
              icon="plus"
              label={gt`New agent`}
              description={gt`Choose an existing thread as the agent’s home.`}
              disabled={busy || !loaded}
              onPress={() => editor.create(null)}
            />
            <ListActionRow
              icon="arrow.clockwise"
              label={gt`Refresh agents`}
              loading={busy}
              onPress={() => void editor.refresh()}
            />
          </SettingsSection>
          {items.map((item) => (
            <AgentRow
              key={item.id}
              item={item}
              scope={scope}
              busy={busy}
              onEdit={() => void editor.edit(item.id)}
            />
          ))}
        </>
      )}
    </AgentPage>
  );
}

// A settled thread may only be in its family. Keep the family mounted after its row arrives.
function useAgentHome(scope: ScopedProjectRef, threadId: ThreadId | null, lookup = true) {
  const { environmentId } = scope;
  const shell = useQuietThreadShell(threadId ? { environmentId, threadId } : null);
  const registry = useContext(RegistryContext);
  const [requested, setRequested] = useState<ThreadId | null>(null);
  const missing = lookup && (!shell || requested === threadId) ? threadId : null;
  if (missing !== requested) setRequested(missing);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- holds the missing home in the shell registry while this row or form is open
  useEffect(
    () => (missing ? threadFamilies.mount(registry, environmentId, missing) : undefined),
    [registry, environmentId, missing],
  );
  const family = useEnvironmentQuery(
    missing && !shell ? threadFamilies.familyAtom(environmentId, missing) : null,
  );
  return {
    home: shell && isPersistentAgentHome(shell, scope) ? shell : null,
    unchecked: !lookup && !shell,
    checking: family.isPending,
    failed: family.error !== null,
    retry: () => {
      if (missing) threadFamilies.refresh(registry, environmentId, missing);
    },
  };
}

function AgentRow(props: {
  readonly item: PersistentAgentSummary;
  readonly scope: ScopedProjectRef;
  readonly busy: boolean;
  readonly onEdit: () => void;
}) {
  const gt = useGT();
  const selectDetail = useSelectWorkspaceDetail();
  const [requested, setRequested] = useState<ThreadId | null>(null);
  const { homeThreadId } = props.item;
  const { home, checking, unchecked, failed, retry } = useAgentHome(
    props.scope,
    homeThreadId,
    requested === homeThreadId,
  );
  return (
    <SettingsSection separated title={props.item.name}>
      {home ? (
        <ListRow
          label={home.title || gt`Untitled thread`}
          description={gt`Open home thread`}
          disabled={props.busy}
          onPress={() =>
            selectDetail({
              name: "Thread",
              params: { environmentId: props.scope.environmentId, threadId: home.id },
            })
          }
        />
      ) : unchecked || checking || failed ? (
        <ListActionRow
          label={failed ? gt`Retry home lookup` : gt`Check home thread`}
          problem={failed ? gt`Could not check the home thread.` : undefined}
          loading={checking}
          disabled={props.busy}
          onPress={failed ? retry : () => setRequested(homeThreadId)}
        />
      ) : null}
      <ListRow
        label={gt`Edit agent`}
        problem={
          home || checking || unchecked || failed
            ? undefined
            : gt`Home thread unavailable. Choose another thread to relink this agent.`
        }
        disabled={props.busy}
        onPress={props.onEdit}
      />
    </SettingsSection>
  );
}

function AgentForm(props: {
  readonly editor: Editor;
  readonly draft: PersistentAgentDraft;
  readonly items: readonly PersistentAgentSummary[];
  readonly scope: ScopedProjectRef;
  readonly busy: boolean;
  readonly error: string | null;
  readonly onCancel: () => void;
}) {
  const gt = useGT();
  const { editor, draft, busy, scope, items } = props;
  const { existing, homeThreadId } = draft;
  const occupied = new Set(
    items.filter((item) => item.id !== existing?.id).map((item) => item.homeThreadId),
  );
  const { home: linked, checking, failed, retry } = useAgentHome(scope, homeThreadId);
  const home = linked && !occupied.has(linked.id) ? linked : null;
  const [picking, setPicking] = useState(false);
  const [savedName] = useState(draft.name);
  return (
    <>
      <SettingsSection
        separated
        title={existing ? gt`Edit agent` : gt`New agent`}
        problem={
          !checking && !failed && !home && homeThreadId ? gt`Home thread unavailable` : undefined
        }
      >
        <ListInputRow
          label={gt`Name`}
          value={draft.name}
          disabled={busy}
          onChangeText={(name) => editor.update({ name })}
        />
        {failed ? (
          <ListActionRow
            label={gt`Retry home lookup`}
            problem={gt`Could not check the home thread.`}
            disabled={busy}
            onPress={retry}
          />
        ) : home ? (
          <ListActionRow
            label={picking ? gt`Keep current home thread` : gt`Change home thread`}
            description={home.title || gt`Untitled thread`}
            disabled={busy}
            onPress={() => setPicking(!picking)}
          />
        ) : null}
      </SettingsSection>
      {checking ? (
        <Text className="px-2 text-base text-foreground-muted">
          <T>Checking home thread…</T>
        </Text>
      ) : !failed && (picking || !home) ? (
        <HomePicker
          scope={scope}
          occupied={occupied}
          selected={homeThreadId}
          busy={busy}
          onPick={(id) => {
            editor.update({ homeThreadId: id });
            setPicking(false);
          }}
        />
      ) : null}
      <SettingsSection title={gt`Instructions`}>
        <ListInputRow
          accessibilityLabel={gt`Instructions`}
          multiline
          value={draft.instructions}
          disabled={busy}
          onChangeText={(instructions) => editor.update({ instructions })}
        />
      </SettingsSection>
      <SettingsSection
        separated
        title={gt`Memory`}
        footer={gt`Saved changes apply on the next turn. Thread history stays intact.`}
      >
        <ListInputRow
          accessibilityLabel={gt`Memory`}
          multiline
          value={draft.memory}
          disabled={busy}
          onChangeText={(memory) => editor.update({ memory })}
        />
        <ListActionRow
          label={gt`Clear memory`}
          tone="danger"
          disabled={busy || draft.memory.length === 0}
          onPress={() =>
            void Dialog.confirm({
              title: gt`Clear memory?`,
              message: gt`Save the agent to apply this change.`,
              confirmText: gt`Clear memory`,
              destructive: true,
              onConfirm: () => editor.update({ memory: "" }),
            })
          }
        />
      </SettingsSection>
      <SettingsSection>
        <SettingsSwitchRow
          label={gt`Allow delegation`}
          subtitle={gt`Other agents in this project can discover this agent and delegate tasks to it.`}
          value={draft.allowDelegation}
          disabled={busy}
          onValueChange={(allowDelegation) => editor.update({ allowDelegation })}
        />
      </SettingsSection>
      <SettingsSection separated problem={props.error ?? undefined}>
        <ListActionRow
          label={gt`Save agent`}
          loading={busy}
          disabled={!canSavePersistentAgent(draft, home !== null)}
          onPress={() => void editor.save()}
        />
        <ListActionRow label={gt`Cancel`} disabled={busy} onPress={props.onCancel} />
      </SettingsSection>
      {existing ? (
        <SettingsSection>
          <ListActionRow
            label={gt`Delete agent`}
            tone="danger"
            disabled={busy}
            onPress={() =>
              void Dialog.confirm({
                title: gt`Delete "${{ name: savedName }}"?`,
                message: gt`This deletes the agent’s instructions and memory and detaches its home and all delegated child threads. Thread history stays intact.`,
                confirmText: gt`Delete agent`,
                destructive: true,
                onConfirm: () => void editor.remove(existing),
              })
            }
          />
        </SettingsSection>
      ) : null}
    </>
  );
}

function HomePicker(props: {
  readonly scope: ScopedProjectRef;
  readonly occupied: ReadonlySet<ThreadId>;
  readonly selected: PersistentAgentDraft["homeThreadId"];
  readonly busy: boolean;
  readonly onPick: (id: ThreadId) => void;
}) {
  const gt = useGT();
  const [query, setQuery] = useState("");
  const [limit, setLimit] = useState(10);
  const { environmentId, projectId } = props.scope;
  const search = useThreadSearch([environmentId], query, {
    titlesOnly: true,
    projectIdsByEnvironment: { [environmentId]: [projectId] },
  });
  const matches = useDestinationThreadShells()
    .filter(
      (thread) =>
        isPersistentAgentHome(thread, props.scope) &&
        !props.occupied.has(thread.id) &&
        threadTitleMatchesQuery(thread.title, query),
    )
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  return (
    <SettingsSection separated title={gt`Choose a home thread`}>
      <ListInputRow
        accessibilityLabel={gt`Search threads`}
        placeholder={gt`Search threads`}
        value={query}
        disabled={props.busy}
        onChangeText={(value) => {
          setQuery(value);
          setLimit(10);
        }}
      />
      {matches.slice(0, limit).map((thread) => (
        <ListChoiceRow
          key={thread.id}
          label={thread.title || gt`Untitled thread`}
          description={[thread.branch, new Date(thread.createdAt).toLocaleString()]
            .filter(Boolean)
            .join(" · ")}
          selected={thread.id === props.selected}
          disabled={props.busy}
          onPress={() => props.onPick(thread.id)}
        />
      ))}
      {matches.length === 0 ? (
        <Text className="p-4 text-base text-foreground-muted">
          {search.isPending
            ? gt`Searching…`
            : search.failed
              ? gt`Could not search older threads.`
              : gt`No available threads found.`}
        </Text>
      ) : null}
      {matches.length > limit ? (
        <ListActionRow
          label={gt`Show more`}
          disabled={props.busy}
          onPress={() => setLimit(limit + 10)}
        />
      ) : null}
    </SettingsSection>
  );
}
