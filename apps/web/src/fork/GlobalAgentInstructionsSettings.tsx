import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useAtomValue } from "@effect/atom-react";
import { Link } from "@tanstack/react-router";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import {
  BundledSkillId,
  GLOBAL_AGENT_ALL_SCOPE_MAX_BYTES,
  GLOBAL_AGENT_MAX_ENABLED_RULES,
  GLOBAL_AGENT_RULE_MAX_BODY_BYTES,
  GLOBAL_AGENT_TOTAL_ENABLED_MAX_BYTES,
  GlobalAgentRuleId,
  OPTIMA_MODE1_STARTER_RULE,
  UNRESOLVED_BUNDLED_SKILL_DIGEST,
  hasForbiddenGlobalRuleDelimiter,
  utf8ByteLength,
  type GlobalAgentInstructionRule,
  type GlobalAgentRuleScope,
  type GlobalAgentRuleSignal,
  type GlobalRuleCohortMetrics,
} from "@t3tools/contracts/globalAgentInstructions";
import { T, Var, useGT } from "gt-react";
import {
  AlertTriangleIcon,
  BarChart3Icon,
  PlusIcon,
  RefreshCwIcon,
  ShieldCheckIcon,
  Trash2Icon,
} from "lucide-react";
import { useState } from "react";

import { appAtomRegistry } from "../rpc/atomRegistry";
import { serverEnvironment } from "../state/server";
import { useAtomCommand } from "../state/use-atom-command";
import { useSettingsScope } from "../components/settings/SettingsScopeContext";
import { SettingsSection } from "../components/settings/settingsLayout";
import { useSearchableSetting } from "../components/settings/settingsSearch";
import { useScopedSettings } from "../components/settings/useScopedSettings";
import { Badge } from "../components/ui/badge";
import { Button } from "../components/ui/button";
import { Input } from "../components/ui/input";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "../components/ui/select";
import { Switch } from "../components/ui/switch";
import { Textarea } from "../components/ui/textarea";

const KNOWN_BUNDLED_SKILL_IDS = [OPTIMA_MODE1_STARTER_RULE.bundledSkillId] as const;

interface RuleDraft {
  readonly isNew: boolean;
  readonly id: string;
  readonly title: string;
  readonly scope: GlobalAgentRuleScope;
  readonly enabled: boolean;
  readonly bundledSkillId: string;
  readonly body: string;
  readonly signalKind: "none" | "delegation";
  readonly crossFamilyOnly: boolean;
  readonly taskPromptKeywords: string;
  readonly excludeTaskPromptKeywords: string;
  readonly userAskKeywords: string;
  readonly userSkipKeywords: string;
}

const EMPTY_DRAFT: RuleDraft = {
  isNew: true,
  id: "",
  title: "",
  scope: "root-only",
  enabled: true,
  bundledSkillId: "",
  body: "",
  signalKind: "none",
  crossFamilyOnly: true,
  taskPromptKeywords: "",
  excludeTaskPromptKeywords: "",
  userAskKeywords: "",
  userSkipKeywords: "",
};

function draftFromRule(rule: GlobalAgentInstructionRule): RuleDraft {
  const sig = rule.signal;
  return {
    isNew: false,
    id: rule.id,
    title: rule.title,
    scope: rule.scope,
    enabled: rule.enabled,
    bundledSkillId: rule.bundledSkillId ?? "",
    body: rule.body,
    signalKind: sig?.kind === "delegation" ? "delegation" : "none",
    crossFamilyOnly: sig?.kind === "delegation" ? sig.crossFamilyOnly === true : true,
    taskPromptKeywords: sig?.kind === "delegation" ? (sig.taskPromptKeywords ?? []).join(", ") : "",
    excludeTaskPromptKeywords:
      sig?.kind === "delegation" ? (sig.excludeTaskPromptKeywords ?? []).join(", ") : "",
    userAskKeywords: sig?.kind === "delegation" ? (sig.userAskKeywords ?? []).join(", ") : "",
    userSkipKeywords: sig?.kind === "delegation" ? (sig.userSkipKeywords ?? []).join(", ") : "",
  };
}

function parseKeywords(raw: string): ReadonlyArray<string> {
  return raw
    .split(",")
    .map((item) => item.trim())
    .filter((item) => item.length > 0);
}

function formatPercent(value: number | null): string {
  if (value === null) return "-";
  return `${(value * 100).toFixed(1)}%`;
}

function formatUsd(value: number | null): string {
  if (value === null) return "-";
  return `$${value.toFixed(3)}`;
}

function formatDuration(seconds: number | null): string {
  if (seconds === null) return "-";
  if (seconds < 60) return `${Math.round(seconds)}s`;
  return `${(seconds / 60).toFixed(1)}m`;
}

function GlobalAgentRuleAnalyticsPanel(props: { readonly environmentId: EnvironmentId }) {
  const gt = useGT();
  const [windowDays, setWindowDays] = useState<number>(30);
  const queryAtom = serverEnvironment.globalAgentInstructionAnalytics({
    environmentId: props.environmentId,
    input: { windowDays },
  });
  const result = useAtomValue(queryAtom);
  const report = AsyncResult.isSuccess(result) ? result.value : null;

  return (
    <div className="mt-4 space-y-3 rounded-lg border border-border bg-card/40 p-3.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <BarChart3Icon className="size-4 text-muted-foreground" aria-hidden />
          <span className="text-sm font-medium">
            <T>Passive rule analytics</T>
          </span>
          <Badge variant="outline" size="sm">
            <T>Zero-diary, thread-clustered</T>
          </Badge>
        </div>
        <div className="flex items-center gap-2">
          <div className="w-28">
            <Select
              value={String(windowDays)}
              onValueChange={(value) => {
                if (value !== null) setWindowDays(Number(value));
              }}
            >
              <SelectTrigger size="sm" aria-label={gt`Analytics window`}>
                <SelectValue>
                  {(value: string | null) => gt`${{ days: value ?? "30" }} days`}
                </SelectValue>
              </SelectTrigger>
              <SelectPopup align="end" alignItemWithTrigger={false}>
                <SelectItem value="7">
                  <T>7 days</T>
                </SelectItem>
                <SelectItem value="30">
                  <T>30 days</T>
                </SelectItem>
                <SelectItem value="90">
                  <T>90 days</T>
                </SelectItem>
              </SelectPopup>
            </Select>
          </div>
          <Button size="xs" variant="outline" onClick={() => appAtomRegistry.refresh(queryAtom)}>
            <RefreshCwIcon className="size-3.5" aria-hidden />
            <T>Refresh</T>
          </Button>
        </div>
      </div>

      {AsyncResult.isFailure(result) ? (
        <p className="text-xs text-destructive-foreground">
          <T>Could not load passive rule analytics for this environment.</T>
        </p>
      ) : report === null ? (
        <p className="text-xs text-muted-foreground">
          <T>Loading passive analytics...</T>
        </p>
      ) : (
        <div className="space-y-3">
          {report.nativeOverlap.baselineConfounded ? (
            <div className="flex items-start gap-2 rounded-md border border-warning/40 bg-warning/8 p-2.5 text-xs text-warning-foreground">
              <AlertTriangleIcon className="mt-0.5 size-3.5 shrink-0" aria-hidden />
              <div>
                <p className="font-medium">
                  <T>Native dotfile overlap detected: baseline confounded</T>
                </p>
                <p className="mt-0.5 opacity-90">{report.nativeOverlap.note}</p>
              </div>
            </div>
          ) : null}

          {report.rules.length === 0 ? (
            <p className="text-xs text-muted-foreground">
              <T>
                No rules have recorded turn provenance in the last <Var>{report.windowDays}</Var>{" "}
                days.
              </T>
            </p>
          ) : (
            <div className="space-y-3">
              {report.rules.map((entry) => (
                <div
                  key={entry.ruleId}
                  className="space-y-2 rounded-md border border-border/80 bg-background/60 p-3"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="font-mono text-xs font-medium">{entry.ruleId}</span>
                      <span className="text-xs text-muted-foreground">{entry.title}</span>
                      {entry.currentVersion !== null ? (
                        <Badge variant="secondary" size="sm">
                          {`v${entry.currentVersion}`}
                        </Badge>
                      ) : (
                        <Badge variant="outline" size="sm">
                          <T>Retired</T>
                        </Badge>
                      )}
                      <Badge variant={entry.currentlyEnabled ? "success" : "outline"} size="sm">
                        {entry.currentlyEnabled ? <T>Enabled</T> : <T>Off</T>}
                      </Badge>
                    </div>
                    <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                      <span>
                        <T>
                          Budget: <Var>{(entry.byteBudgetShare * 100).toFixed(1)}%</Var>
                        </T>
                      </span>
                      <span>
                        <T>
                          Mixed-history threads: <Var>{entry.mixedHistoryThreads}</Var>
                        </T>
                      </span>
                      <span>
                        <T>
                          Deferred reloads: <Var>{entry.deferredReloadTurns}</Var>
                        </T>
                      </span>
                    </div>
                  </div>

                  {entry.currentBundledSkillUnresolved && entry.currentBundledSkillId !== null ? (
                    <p className="rounded border border-warning/40 bg-warning/10 px-2 py-1 text-xs text-warning-foreground">
                      <T>
                        Bundled skill <Var>{entry.currentBundledSkillId}</Var> is not present in
                        this server build. The skill locator is omitted until resolved.
                      </T>
                    </p>
                  ) : null}

                  {entry.lowActivityNote !== null ? (
                    <p className="rounded bg-muted/60 px-2 py-1 text-xs text-muted-foreground">
                      {entry.lowActivityNote}
                    </p>
                  ) : null}

                  {entry.cohorts.length === 0 ? (
                    <p className="text-xs text-muted-foreground">
                      <T>
                        UNOBSERVED: no clean single-digest threads in the last{" "}
                        <Var>{report.windowDays}</Var> days.
                      </T>
                    </p>
                  ) : (
                    <div className="space-y-2">
                      {entry.cohorts.map((cohort) => (
                        <CohortRow
                          key={cohort.ruleDigest}
                          cohort={cohort}
                          environmentId={props.environmentId}
                        />
                      ))}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}

          <div className="space-y-0.5 border-t border-border/60 pt-2 text-2xs text-muted-foreground">
            {report.methodNotes.map((note) => (
              <p key={note}>{`• ${note}`}</p>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

function CohortRow(props: {
  readonly cohort: GlobalRuleCohortMetrics;
  readonly environmentId: EnvironmentId;
}) {
  const gt = useGT();
  const { cohort } = props;
  const matchHeading =
    cohort.matchLabel === "likely_rule_match"
      ? gt`Auto likely matches`
      : cohort.matchLabel === "cross_family_delegation"
        ? gt`Auto cross-family delegations`
        : gt`Signal unconfigured`;
  const rateDetail =
    cohort.autoMatchThreads.rate !== null
      ? gt`(${{ rate: formatPercent(cohort.autoMatchThreads.rate) }}, 95% CI ${{ low: formatPercent(cohort.autoMatchThreads.wilson95Low) }} to ${{ high: formatPercent(cohort.autoMatchThreads.wilson95High) }})`
      : gt`(UNOBSERVED)`;

  return (
    <div className="space-y-1.5 rounded border border-border/60 p-2.5 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <Badge variant="outline" size="sm">
            {cohort.bundledSkillDigest !== null ? (
              <T>
                <Var>{cohort.versions.map((v) => `v${v}`).join("/")}</Var> · skill{" "}
                <Var>
                  {cohort.bundledSkillDigest === UNRESOLVED_BUNDLED_SKILL_DIGEST
                    ? gt`unresolved`
                    : cohort.bundledSkillDigest.slice(0, 12)}
                </Var>
              </T>
            ) : (
              cohort.versions.map((v) => `v${v}`).join("/")
            )}
          </Badge>
          <span className="font-mono text-2xs text-muted-foreground">
            {cohort.ruleDigest.slice(0, 12)}
          </span>
          <Badge variant="secondary" size="sm">
            {cohort.scope}
          </Badge>
          <span className="text-muted-foreground">{`${cohort.byteLength} B`}</span>
          <span className="text-2xs text-muted-foreground">
            <T>
              Shadow: <Var>{cohort.shadowBreakdown.clean}</Var> clean /{" "}
              <Var>{cohort.shadowBreakdown.shadowed}</Var> shadowed /{" "}
              <Var>{cohort.shadowBreakdown.unknown}</Var> unknown
            </T>
          </span>
          {cohort.bundledSkillId !== null ? (
            <span className="text-2xs text-muted-foreground">
              <T>
                Skill loaded (triggered):{" "}
                <Var>{cohort.bundledSkillLoads.loadedAmongTriggered.numerator}</Var>/
                <Var>{cohort.bundledSkillLoads.loadedAmongTriggered.denominator}</Var>
              </T>
            </span>
          ) : null}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span>
            <T>
              Clean threads:{" "}
              <strong>
                <Var>{cohort.cleanThreads}</Var>
              </strong>
            </T>
          </span>
          <span className="text-muted-foreground">
            <T>
              Segments: <Var>{cohort.requestSegments}</Var>
            </T>
          </span>
          <Badge
            variant={
              cohort.autoMatchThreads.status === "OBSERVED"
                ? "info"
                : cohort.autoMatchThreads.status === "LOW_SAMPLE"
                  ? "warning"
                  : "outline"
            }
            size="sm"
          >
            {cohort.autoMatchThreads.status}
          </Badge>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-3">
        <div className="rounded bg-muted/40 p-2">
          <div className="text-2xs text-muted-foreground">{matchHeading}</div>
          <div className="mt-0.5 font-medium">
            {`${cohort.autoMatchThreads.numerator}/${cohort.autoMatchThreads.denominator} ${rateDetail}`}
          </div>
          <div className="mt-0.5 text-2xs text-muted-foreground">
            <T>
              Manual asks: <Var>{cohort.directManualAskThreads}</Var> direct,{" "}
              <Var>{cohort.laterManualAskThreads}</Var> later,{" "}
              <Var>{cohort.ambiguousAskSkipThreads}</Var> ambiguous. Recall:{" "}
              <Var>{cohort.trueRecallStatus}</Var>
            </T>
          </div>
        </div>

        <div className="rounded bg-muted/40 p-2">
          <div className="text-2xs text-muted-foreground">
            <T>Friction (decomposed)</T>
          </div>
          <div className="mt-0.5 text-2xs">
            <T>
              Explicit skip:{" "}
              <strong>
                <Var>{cohort.friction.explicitSkipThreads}</Var>
              </strong>
              , stop during child:{" "}
              <strong>
                <Var>{cohort.friction.userStopDuringChildThreads}</Var>
              </strong>
            </T>
          </div>
          <div className="mt-0.5 text-2xs text-muted-foreground">
            <T>
              Cancelled child: <Var>{cohort.friction.childCancelledThreads}</Var>, rolled back:{" "}
              <Var>{cohort.friction.rolledBackThreads}</Var>, misrouted launch:{" "}
              <Var>{cohort.friction.misroutedLaunchThreads}</Var>
            </T>
          </div>
        </div>

        <div className="rounded bg-muted/40 p-2">
          <div className="text-2xs text-muted-foreground">
            <T>
              Child overhead (<Var>{cohort.overhead.matchedDelegations}</Var> tasks)
            </T>
          </div>
          <div className="mt-0.5 text-2xs">
            <T>
              Duration:{" "}
              <strong>
                <Var>{formatDuration(cohort.overhead.durationSeconds.median)}</Var>
              </strong>{" "}
              (p90 <Var>{formatDuration(cohort.overhead.durationSeconds.p90)}</Var>), cost:{" "}
              <strong>
                <Var>{formatUsd(cohort.overhead.estimatedUsd.median)}</Var>
              </strong>
            </T>
          </div>
          <div className="mt-0.5 text-2xs text-muted-foreground">
            <T>
              Median turns: <Var>{cohort.overhead.childTurns.median ?? "-"}</Var>, token coverage:{" "}
              <Var>{formatPercent(cohort.overhead.tokenCoverageRatio)}</Var>, remote unobserved:{" "}
              <Var>{cohort.overhead.remoteUsageUnobserved}</Var>
            </T>
          </div>
        </div>
      </div>

      {cohort.sampleThreads.length > 0 ? (
        <div className="flex flex-wrap items-center gap-1.5 pt-1">
          <span className="text-2xs text-muted-foreground">
            <T>Inspect threads:</T>
          </span>
          {cohort.sampleThreads.slice(0, 8).map((ref) => (
            <Link
              key={`${ref.threadId}:${ref.bucket}`}
              to="/$environmentId/$threadId"
              params={{ environmentId: props.environmentId, threadId: ref.threadId }}
              className="inline-flex items-center gap-1 rounded border border-border/70 px-1.5 py-0.5 text-2xs hover:bg-accent"
            >
              <span className="max-w-36 truncate">{ref.title}</span>
              <span className="text-muted-foreground">{`(${ref.bucket.replaceAll("_", " ")})`}</span>
            </Link>
          ))}
        </div>
      ) : null}
    </div>
  );
}

export function GlobalAgentInstructionsSettings() {
  const gt = useGT();
  const searchable = useSearchableSetting();
  const { scope, target } = useSettingsScope();
  const settings = useScopedSettings();
  const environmentId = scope.kind === "environment" ? scope.environmentId : target?.environmentId;

  const upsertRule = useAtomCommand(serverEnvironment.upsertGlobalAgentInstructionRule, {
    label: gt`save global agent instruction rule`,
    reportFailure: false,
  });
  const deleteRule = useAtomCommand(serverEnvironment.deleteGlobalAgentInstructionRule, {
    label: gt`delete global agent instruction rule`,
    reportFailure: false,
  });
  const setRuleEnabled = useAtomCommand(serverEnvironment.setGlobalAgentInstructionRuleEnabled, {
    label: gt`toggle global agent instruction rule`,
    reportFailure: false,
  });

  const [draft, setDraft] = useState<RuleDraft | null>(null);
  const [showAnalytics, setShowAnalytics] = useState(false);
  const [saving, setSaving] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const canWrite = useAtomValue(
    environmentId === undefined
      ? serverEnvironment.upsertGlobalAgentInstructionRule.permissionAtom("" as EnvironmentId)
      : serverEnvironment.upsertGlobalAgentInstructionRule.permissionAtom(environmentId),
  );

  const overlapAtom =
    environmentId === undefined
      ? null
      : serverEnvironment.globalAgentInstructionNativeOverlap({
          environmentId,
          input: {},
        });
  const overlapResult = useAtomValue(
    overlapAtom ??
      serverEnvironment.globalAgentInstructionNativeOverlap({
        environmentId: "" as EnvironmentId,
        input: {},
      }),
  );
  const overlap =
    overlapAtom !== null && AsyncResult.isSuccess(overlapResult) ? overlapResult.value : null;

  if (scope.kind === "project" || scope.kind === "checkout" || environmentId === undefined) {
    return null;
  }

  const rules = settings.globalAgentInstructions.rules;
  const enabledRules = rules.filter((rule) => rule.enabled);
  const totalEnabledBytes = enabledRules.reduce((sum, rule) => sum + utf8ByteLength(rule.body), 0);
  const allScopeBytes = enabledRules
    .filter((rule) => rule.scope === "all")
    .reduce((sum, rule) => sum + utf8ByteLength(rule.body), 0);
  const existingOptimaStarter = rules.find((rule) => rule.id === OPTIMA_MODE1_STARTER_RULE.id);
  const hasOptimaStarter = existingOptimaStarter !== undefined;
  const optimaStarterNeedsUpgrade =
    existingOptimaStarter !== undefined &&
    (existingOptimaStarter.bundledSkillId !== OPTIMA_MODE1_STARTER_RULE.bundledSkillId ||
      existingOptimaStarter.signal?.kind !== "delegation" ||
      (existingOptimaStarter.signal.excludeTaskPromptKeywords?.length ?? 0) === 0);

  const handleSaveDraft = async () => {
    if (draft === null || saving) return;
    setErrorMessage(null);
    const trimmedId = draft.id.trim();
    if (!/^[a-z0-9][a-z0-9._-]{0,63}$/.test(trimmedId)) {
      setErrorMessage(gt`Rule ID must be 1 to 64 lowercase letters, digits, '.', '_', or '-'.`);
      return;
    }
    if (draft.isNew && rules.some((rule) => rule.id === trimmedId)) {
      setErrorMessage(gt`A rule with this ID already exists. Edit the existing rule instead.`);
      return;
    }
    if (draft.title.trim().length === 0) {
      setErrorMessage(gt`Title is required.`);
      return;
    }
    if (draft.body.trim().length === 0) {
      setErrorMessage(gt`Rule body is required.`);
      return;
    }
    if (utf8ByteLength(draft.body) > GLOBAL_AGENT_RULE_MAX_BODY_BYTES) {
      setErrorMessage(
        gt`Rule body exceeds ${{ maxBytes: GLOBAL_AGENT_RULE_MAX_BODY_BYTES }} UTF-8 bytes.`,
      );
      return;
    }
    if (hasForbiddenGlobalRuleDelimiter(draft.body)) {
      setErrorMessage(gt`Rule body contains a forbidden T3 instruction delimiter.`);
      return;
    }
    const trimmedSkillId = draft.bundledSkillId.trim();
    if (trimmedSkillId.length > 0 && !/^[a-z0-9][a-z0-9._-]{0,63}$/.test(trimmedSkillId)) {
      setErrorMessage(
        gt`Bundled skill ID must be 1 to 64 lowercase letters, digits, '.', '_', or '-'.`,
      );
      return;
    }
    const signal: GlobalAgentRuleSignal =
      draft.signalKind === "delegation"
        ? {
            kind: "delegation",
            crossFamilyOnly: draft.crossFamilyOnly,
            taskPromptKeywords: parseKeywords(draft.taskPromptKeywords),
            excludeTaskPromptKeywords: parseKeywords(draft.excludeTaskPromptKeywords),
            userAskKeywords: parseKeywords(draft.userAskKeywords),
            userSkipKeywords: parseKeywords(draft.userSkipKeywords),
          }
        : { kind: "none" };
    setSaving(true);
    const result = await upsertRule({
      environmentId,
      input: {
        id: GlobalAgentRuleId.make(trimmedId),
        title: draft.title.trim(),
        scope: draft.scope,
        enabled: draft.enabled,
        body: draft.body,
        bundledSkillId: trimmedSkillId.length === 0 ? null : BundledSkillId.make(trimmedSkillId),
        signal,
      },
    });
    setSaving(false);
    if (result._tag === "Failure") {
      setErrorMessage(String(result.cause));
      return;
    }
    setDraft(null);
    if (overlapAtom !== null) appAtomRegistry.refresh(overlapAtom);
  };

  const handleAddOrUpgradeOptimaStarter = async () => {
    if (saving || (hasOptimaStarter && !optimaStarterNeedsUpgrade)) return;
    setErrorMessage(null);
    setSaving(true);
    const result = await upsertRule({
      environmentId,
      input: {
        id: OPTIMA_MODE1_STARTER_RULE.id,
        title: existingOptimaStarter?.title ?? OPTIMA_MODE1_STARTER_RULE.title,
        scope: OPTIMA_MODE1_STARTER_RULE.scope,
        enabled: existingOptimaStarter?.enabled ?? true,
        body: OPTIMA_MODE1_STARTER_RULE.body,
        bundledSkillId: OPTIMA_MODE1_STARTER_RULE.bundledSkillId,
        signal: {
          kind: OPTIMA_MODE1_STARTER_RULE.signal.kind,
          crossFamilyOnly: OPTIMA_MODE1_STARTER_RULE.signal.crossFamilyOnly,
          taskPromptKeywords: [...OPTIMA_MODE1_STARTER_RULE.signal.taskPromptKeywords],
          excludeTaskPromptKeywords: [
            ...OPTIMA_MODE1_STARTER_RULE.signal.excludeTaskPromptKeywords,
          ],
          userAskKeywords: [...OPTIMA_MODE1_STARTER_RULE.signal.userAskKeywords],
          userSkipKeywords: [...OPTIMA_MODE1_STARTER_RULE.signal.userSkipKeywords],
        },
      },
    });
    setSaving(false);
    if (result._tag === "Failure") {
      setErrorMessage(String(result.cause));
      return;
    }
    if (overlapAtom !== null) appAtomRegistry.refresh(overlapAtom);
  };

  const handleToggleRule = async (ruleId: GlobalAgentRuleId, enabled: boolean) => {
    if (saving) return;
    setErrorMessage(null);
    setSaving(true);
    const result = await setRuleEnabled({
      environmentId,
      input: { id: ruleId, enabled },
    });
    setSaving(false);
    if (result._tag === "Failure") {
      setErrorMessage(String(result.cause));
    }
  };

  const handleDeleteRule = async (ruleId: GlobalAgentRuleId) => {
    if (saving) return;
    setErrorMessage(null);
    setSaving(true);
    const result = await deleteRule({
      environmentId,
      input: { id: ruleId },
    });
    setSaving(false);
    if (result._tag === "Failure") {
      setErrorMessage(String(result.cause));
      return;
    }
    if (overlapAtom !== null) appAtomRegistry.refresh(overlapAtom);
  };

  const draftBodyBytes = draft === null ? 0 : utf8ByteLength(draft.body);
  const draftHasDelimiter = draft !== null && hasForbiddenGlobalRuleDelimiter(draft.body);
  const overlapSummary = overlap
    ? [
        ...overlap.findings.map((f) => `${f.provider}: ${f.fileName}`),
        ...(overlap.nativeSkillFindings ?? []).map((s) => `${s.provider}: ${s.skillName}/SKILL.md`),
      ].join(", ")
    : "";

  return (
    <SettingsSection
      id={searchable("global-agent-instructions").id}
      title={gt`Global agent instructions`}
      description={gt`Versioned cross-provider rules injected across Codex, Claude, Antigravity/ACP, OpenCode, Cursor, Copilot, Muse, and Pi with passive thread-level analytics.`}
    >
      <div className="space-y-3 py-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
            <Badge variant="secondary" size="sm">
              <T>
                <Var>{enabledRules.length}</Var>/<Var>{GLOBAL_AGENT_MAX_ENABLED_RULES}</Var> enabled
              </T>
            </Badge>
            <span>
              <T>
                Total: <Var>{totalEnabledBytes.toLocaleString()}</Var> /{" "}
                <Var>{GLOBAL_AGENT_TOTAL_ENABLED_MAX_BYTES.toLocaleString()}</Var> B
              </T>
            </span>
            <span>
              <T>
                All-scope: <Var>{allScopeBytes.toLocaleString()}</Var> /{" "}
                <Var>{GLOBAL_AGENT_ALL_SCOPE_MAX_BYTES.toLocaleString()}</Var> B
              </T>
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button size="xs" variant="outline" onClick={() => setShowAnalytics((prev) => !prev)}>
              <BarChart3Icon className="size-3.5" aria-hidden />
              {showAnalytics ? <T>Hide analytics</T> : <T>Passive analytics</T>}
            </Button>
            {!hasOptimaStarter || optimaStarterNeedsUpgrade ? (
              <Button
                size="xs"
                variant="outline"
                disabled={!canWrite || saving || draft !== null}
                onClick={() => void handleAddOrUpgradeOptimaStarter()}
              >
                <ShieldCheckIcon className="size-3.5" aria-hidden />
                {optimaStarterNeedsUpgrade ? (
                  <T>Upgrade Optima starter</T>
                ) : (
                  <T>Add Optima Mode 1 starter</T>
                )}
              </Button>
            ) : null}
            <Button
              size="xs"
              variant="default"
              disabled={!canWrite || saving || draft !== null}
              onClick={() => {
                setErrorMessage(null);
                setDraft(EMPTY_DRAFT);
              }}
            >
              <PlusIcon className="size-3.5" aria-hidden />
              <T>New rule</T>
            </Button>
          </div>
        </div>

        {overlap?.baselineConfounded ? (
          <div className="flex items-start gap-2 rounded-md border border-warning/40 bg-warning/8 p-2.5 text-xs text-warning-foreground">
            <AlertTriangleIcon className="mt-0.5 size-3.5 shrink-0" aria-hidden />
            <div className="space-y-1">
              <p className="font-medium">
                <T>
                  Duplicate rules found in native provider files (<Var>{overlapSummary}</Var>)
                </T>
              </p>
              <p className="opacity-90">{overlap.note}</p>
            </div>
          </div>
        ) : null}

        {errorMessage !== null ? (
          <p className="rounded-md border border-destructive/40 bg-destructive/10 px-2.5 py-1.5 text-xs text-destructive-foreground">
            {errorMessage}
          </p>
        ) : null}

        {rules.length === 0 && draft === null ? (
          <p className="text-xs text-muted-foreground">
            <T>
              No global rules configured yet. Add a custom rule or install the opt-in Optima Mode 1
              starter template.
            </T>
          </p>
        ) : (
          <div className="space-y-2">
            {rules.map((rule) => {
              const bytes = utf8ByteLength(rule.body);
              return (
                <div
                  key={rule.id}
                  className="flex flex-wrap items-start justify-between gap-3 rounded-md border border-border bg-card/30 p-3"
                >
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="font-mono text-xs font-medium">{rule.id}</span>
                      <span className="text-sm font-medium">{rule.title}</span>
                      <Badge variant="secondary" size="sm">
                        {`v${rule.version}`}
                      </Badge>
                      <Badge variant={rule.scope === "root-only" ? "info" : "outline"} size="sm">
                        {rule.scope}
                      </Badge>
                      {rule.bundledSkillId !== undefined ? (
                        <Badge variant="outline" size="sm">
                          {`skill: ${rule.bundledSkillId}`}
                        </Badge>
                      ) : null}
                      <span className="text-xs text-muted-foreground">
                        {`${bytes.toLocaleString()} / ${GLOBAL_AGENT_RULE_MAX_BODY_BYTES.toLocaleString()} B`}
                      </span>
                    </div>
                    <p className="line-clamp-2 whitespace-pre-wrap text-xs text-muted-foreground">
                      {rule.body}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <Switch
                      checked={rule.enabled}
                      disabled={!canWrite || saving || draft !== null}
                      aria-label={gt`Enable ${{ id: rule.id }}`}
                      onCheckedChange={(checked) => {
                        void handleToggleRule(rule.id, checked);
                      }}
                    />
                    <Button
                      size="xs"
                      variant="outline"
                      disabled={!canWrite || saving || draft !== null}
                      onClick={() => {
                        setErrorMessage(null);
                        setDraft(draftFromRule(rule));
                      }}
                    >
                      <T>Edit</T>
                    </Button>
                    <Button
                      size="xs"
                      variant="ghost"
                      disabled={!canWrite || saving || draft !== null}
                      aria-label={gt`Delete ${{ id: rule.id }}`}
                      onClick={() => {
                        void handleDeleteRule(rule.id);
                      }}
                    >
                      <Trash2Icon className="size-3.5" aria-hidden />
                    </Button>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {draft !== null ? (
          <div className="space-y-3 rounded-lg border border-border bg-card/50 p-3.5">
            <div className="flex items-center justify-between">
              <span className="text-sm font-medium">
                {draft.isNew ? (
                  <T>New global rule</T>
                ) : (
                  <T>
                    Edit rule: <Var>{draft.id}</Var>
                  </T>
                )}
              </span>
              <span className="text-xs text-muted-foreground">
                <T>
                  Editing body or scope bumps version; content digest tracks exact rendered text.
                </T>
              </span>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div className="space-y-1">
                <label className="text-xs font-medium text-muted-foreground">
                  <T>Rule ID</T>
                </label>
                <Input
                  size="sm"
                  disabled={!draft.isNew}
                  placeholder="optima-mode1"
                  value={draft.id}
                  onChange={(e) => setDraft({ ...draft, id: e.target.value })}
                />
              </div>
              <div className="space-y-1">
                <label className="text-xs font-medium text-muted-foreground">
                  <T>Title (UI only, not sent to model)</T>
                </label>
                <Input
                  size="sm"
                  placeholder={gt`Optima Review Mode 1`}
                  value={draft.title}
                  onChange={(e) => setDraft({ ...draft, title: e.target.value })}
                />
              </div>
              <div className="space-y-1">
                <label className="text-xs font-medium text-muted-foreground">
                  <T>Scope</T>
                </label>
                <Select
                  value={draft.scope}
                  onValueChange={(value) => {
                    if (value === "root-only" || value === "all") {
                      setDraft({
                        ...draft,
                        scope: value,
                        ...(value === "all" ? { bundledSkillId: "" } : {}),
                      });
                    }
                  }}
                >
                  <SelectTrigger size="sm" aria-label={gt`Rule scope`}>
                    <SelectValue>
                      {(value: GlobalAgentRuleScope | null) =>
                        value === "all"
                          ? gt`all (root and subagents)`
                          : gt`root-only (no child recursion)`
                      }
                    </SelectValue>
                  </SelectTrigger>
                  <SelectPopup align="end" alignItemWithTrigger={false}>
                    <SelectItem value="root-only">
                      <T>root-only (no child recursion)</T>
                    </SelectItem>
                    <SelectItem value="all">
                      <T>all (root and subagents)</T>
                    </SelectItem>
                  </SelectPopup>
                </Select>
              </div>
            </div>

            <div className="space-y-1">
              <label className="text-xs font-medium text-muted-foreground">
                <T>Bundled skill (optional; root-only rules delivered via T3 MCP)</T>
              </label>
              <Select
                disabled={draft.scope === "all"}
                value={draft.bundledSkillId.length === 0 ? "__none__" : draft.bundledSkillId}
                onValueChange={(value) => {
                  if (value === "__none__" || value === null) {
                    setDraft({ ...draft, bundledSkillId: "" });
                  } else {
                    setDraft({ ...draft, bundledSkillId: value });
                  }
                }}
              >
                <SelectTrigger size="sm" aria-label={gt`Bundled skill`}>
                  <SelectValue>
                    {(value: string | null) =>
                      !value || value === "__none__" ? gt`None (self-contained rule)` : value
                    }
                  </SelectValue>
                </SelectTrigger>
                <SelectPopup align="start" alignItemWithTrigger={false}>
                  <SelectItem value="__none__">
                    <T>None (self-contained rule)</T>
                  </SelectItem>
                  {KNOWN_BUNDLED_SKILL_IDS.map((skillId) => (
                    <SelectItem key={skillId} value={skillId}>
                      {skillId}
                    </SelectItem>
                  ))}
                  {draft.bundledSkillId.length > 0 &&
                  !(KNOWN_BUNDLED_SKILL_IDS as ReadonlyArray<string>).includes(
                    draft.bundledSkillId,
                  ) ? (
                    <SelectItem value={draft.bundledSkillId}>
                      <T>
                        <Var>{draft.bundledSkillId}</Var> (unresolved)
                      </T>
                    </SelectItem>
                  ) : null}
                </SelectPopup>
              </Select>
            </div>

            <div className="space-y-1">
              <div className="flex items-center justify-between text-xs">
                <label className="font-medium text-muted-foreground">
                  <T>Rule body</T>
                </label>
                <span
                  className={
                    draftBodyBytes > GLOBAL_AGENT_RULE_MAX_BODY_BYTES || draftHasDelimiter
                      ? "text-destructive-foreground"
                      : "text-muted-foreground"
                  }
                >
                  <T>
                    <Var>{draftBodyBytes.toLocaleString()}</Var> /{" "}
                    <Var>{GLOBAL_AGENT_RULE_MAX_BODY_BYTES.toLocaleString()}</Var> UTF-8 bytes
                  </T>
                  {draftHasDelimiter ? (
                    <>
                      {" "}
                      <T>(Forbidden T3 delimiter detected)</T>
                    </>
                  ) : null}
                </span>
              </div>
              <Textarea
                rows={6}
                placeholder={gt`Write concise, cross-provider behavioral guidance...`}
                value={draft.body}
                onChange={(e) => setDraft({ ...draft, body: e.target.value })}
              />
            </div>

            <div className="space-y-2 rounded-md border border-border/70 p-2.5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium">
                  <T>Passive analytics signal (owner-only; hidden from agents)</T>
                </span>
                <div className="w-40">
                  <Select
                    value={draft.signalKind}
                    onValueChange={(value) => {
                      if (value === "none" || value === "delegation") {
                        setDraft({ ...draft, signalKind: value });
                      }
                    }}
                  >
                    <SelectTrigger size="sm" aria-label={gt`Passive signal kind`}>
                      <SelectValue>
                        {(value: "none" | "delegation" | null) =>
                          value === "delegation" ? gt`Delegation signal` : gt`No signal`
                        }
                      </SelectValue>
                    </SelectTrigger>
                    <SelectPopup align="end" alignItemWithTrigger={false}>
                      <SelectItem value="none">
                        <T>No signal</T>
                      </SelectItem>
                      <SelectItem value="delegation">
                        <T>Delegation signal</T>
                      </SelectItem>
                    </SelectPopup>
                  </Select>
                </div>
              </div>

              {draft.signalKind === "delegation" ? (
                <div className="space-y-2 pt-1">
                  <div className="flex items-center gap-2 text-xs">
                    <Switch
                      checked={draft.crossFamilyOnly}
                      aria-label={gt`Cross-family delegations only`}
                      onCheckedChange={(checked) =>
                        setDraft({ ...draft, crossFamilyOnly: checked })
                      }
                    />
                    <span>
                      <T>Cross-family delegations only (for example Gemini to Claude or OpenAI)</T>
                    </span>
                  </div>
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                    <div className="space-y-1">
                      <label className="text-2xs text-muted-foreground">
                        <T>Task prompt keywords (header match)</T>
                      </label>
                      <Input
                        size="sm"
                        // oxlint-disable-next-line t3code/no-untranslated-copy -- Keyword match placeholder stays English.
                        placeholder="optima audit, mode 1, a1 -> a2"
                        value={draft.taskPromptKeywords}
                        onChange={(e) => setDraft({ ...draft, taskPromptKeywords: e.target.value })}
                      />
                    </div>
                    <div className="space-y-1">
                      <label className="text-2xs text-muted-foreground">
                        <T>Exclude task prompt keywords (header)</T>
                      </label>
                      <Input
                        size="sm"
                        // oxlint-disable-next-line t3code/no-untranslated-copy -- Keyword match placeholder stays English.
                        placeholder="mode 2, p0-uncapped, p1-uncapped"
                        value={draft.excludeTaskPromptKeywords}
                        onChange={(e) =>
                          setDraft({ ...draft, excludeTaskPromptKeywords: e.target.value })
                        }
                      />
                    </div>
                    <div className="space-y-1">
                      <label className="text-2xs text-muted-foreground">
                        <T>User manual-ask keywords</T>
                      </label>
                      <Input
                        size="sm"
                        // oxlint-disable-next-line t3code/no-untranslated-copy -- Keyword match placeholder stays English.
                        placeholder="optima, mode 1, cross-provider audit"
                        value={draft.userAskKeywords}
                        onChange={(e) => setDraft({ ...draft, userAskKeywords: e.target.value })}
                      />
                    </div>
                    <div className="space-y-1">
                      <label className="text-2xs text-muted-foreground">
                        <T>User skip/opt-out keywords</T>
                      </label>
                      <Input
                        size="sm"
                        // oxlint-disable-next-line t3code/no-untranslated-copy -- Keyword match placeholder stays English.
                        placeholder="skip optima, skip the optima, no optima"
                        value={draft.userSkipKeywords}
                        onChange={(e) => setDraft({ ...draft, userSkipKeywords: e.target.value })}
                      />
                    </div>
                  </div>
                </div>
              ) : null}
            </div>

            <div className="flex items-center justify-end gap-2">
              <Button
                size="xs"
                variant="outline"
                disabled={saving}
                onClick={() => {
                  setErrorMessage(null);
                  setDraft(null);
                }}
              >
                <T>Cancel</T>
              </Button>
              <Button
                size="xs"
                variant="default"
                disabled={!canWrite || saving || draftHasDelimiter}
                onClick={() => void handleSaveDraft()}
              >
                {saving ? <T>Saving...</T> : <T>Save rule</T>}
              </Button>
            </div>
          </div>
        ) : null}

        {showAnalytics ? <GlobalAgentRuleAnalyticsPanel environmentId={environmentId} /> : null}
      </div>
    </SettingsSection>
  );
}
