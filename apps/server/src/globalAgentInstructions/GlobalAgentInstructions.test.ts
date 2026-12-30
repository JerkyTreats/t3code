import { describe, expect, it } from "@effect/vitest";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import {
  IsoDateTime,
  NodeId,
  PositiveInt,
  ProviderSessionId,
  ProviderThreadId,
  ProviderTurnId,
  RunAttemptId,
  ThreadId,
} from "@t3tools/contracts/baseSchemas";
import {
  BundledSkillDigest,
  BundledSkillId,
  EMPTY_GLOBAL_RULE_BUNDLE_DIGEST,
  GlobalAgentRuleId,
  OPTIMA_MODE1_STARTER_RULE,
} from "@t3tools/contracts/globalAgentInstructions";
import type { OrchestrationV2ProviderTurn } from "@t3tools/contracts/orchestrationV2";
import { AuthProvidersManageScope, AuthSettingsWriteScope } from "@t3tools/contracts/auth";
import { requiredScopesForServerSettingsPatch } from "@t3tools/contracts/settings";
import { compileGlobalAgentInstructions } from "@t3tools/provider-core/server/globalAgentInstructions";
import { withPreviousProviderTurnUsage } from "@t3tools/shared/orchestrationV2Timeline";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";

import * as ServerConfig from "../config.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as ManagedPolicy from "../policy/ManagedPolicy.ts";
import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as GlobalRuleSnapshotStore from "./GlobalRuleSnapshotStore.ts";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { utf8ByteLength } from "@t3tools/contracts/globalAgentInstructions";
import { makeClaudeQueryOptions } from "../orchestration-v2/Adapters/ClaudeAdapter.ts";
import { buildCodexAdditionalContext } from "../provider/CodexDeveloperInstructions.ts";
import * as BundledSkillsService from "./BundledSkillsService.ts";
import * as GlobalAgentInstructionsService from "./GlobalAgentInstructionsService.ts";
import {
  classifyUserAskSkipText,
  computeExploratoryRate,
  isCrossFamilyDelegation,
  matchesDelegationTaskPrompt,
  resolveModelLineageFamily,
} from "./GlobalAgentRuleAnalyticsService.ts";

describe("GlobalAgentInstructions server owners", () => {
  describe("provenance carry-forward (Optima R4 & R5)", () => {
    it("preserves globalRuleProvenance across updates and allows explicit not_landed override", () => {
      const started: OrchestrationV2ProviderTurn = {
        id: ProviderTurnId.make("turn-1"),
        providerThreadId: ProviderThreadId.make("pt-1"),
        nodeId: NodeId.make("node-1"),
        runAttemptId: RunAttemptId.make("attempt-1"),
        nativeTurnRef: null,
        ordinal: PositiveInt.make(1),
        status: "running",
        startedAt: DateTime.makeUnsafe("2026-12-29T00:00:00.000Z"),
        completedAt: null,
        globalRuleProvenance: {
          bundleDigest: "abc123",
          delivery: "injected",
        },
      };
      const completedWithoutProvenance: OrchestrationV2ProviderTurn = {
        ...started,
        status: "completed",
        completedAt: DateTime.makeUnsafe("2026-12-29T00:01:00.000Z"),
        globalRuleProvenance: undefined,
      };
      const carried = withPreviousProviderTurnUsage([started], completedWithoutProvenance);
      expect(carried.globalRuleProvenance).toEqual({
        bundleDigest: "abc123",
        delivery: "injected",
      });

      const rejected: OrchestrationV2ProviderTurn = {
        ...completedWithoutProvenance,
        globalRuleProvenance: {
          bundleDigest: "abc123",
          delivery: "not_landed",
        },
      };
      const overridden = withPreviousProviderTurnUsage([carried], rejected);
      expect(overridden.globalRuleProvenance).toEqual({
        bundleDigest: "abc123",
        delivery: "not_landed",
      });
    });
  });

  describe("authorization dual-scope enforcement (Optima Tradeoff 2)", () => {
    it("requires both settings:write and providers:manage when patching globalAgentInstructions", () => {
      const scopes = requiredScopesForServerSettingsPatch({
        globalAgentInstructions: { rules: [] },
      });
      expect(scopes).toContain(AuthSettingsWriteScope);
      expect(scopes).toContain(AuthProvidersManageScope);
    });
  });

  describe("settings.json malformed rule tolerance and round-trip preservation (Optima C1 / R9 / Gate 6)", () => {
    it.effect(
      "keeps valid rules and other settings when one rule is malformed, and preserves skipped raw rule across unrelated saves",
      () =>
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const path = yield* Path.Path;
          const testConfig = Layer.fresh(
            ServerConfig.layerTest(process.cwd(), { prefix: "t3-global-rules-test-" }),
          );
          const testLayer = ServerSettings.layer.pipe(
            Layer.provide(ServerSecretStore.layer),
            Layer.provide(ManagedPolicy.layerTest()),
            Layer.provideMerge(Layer.fresh(SqlitePersistence.layerMemory)),
            Layer.provideMerge(testConfig),
            Layer.provideMerge(NodeCrypto.layer),
            Layer.provideMerge(NodeServices.layer),
          );

          const { loaded, rawAfterUnrelatedSave } = yield* Effect.gen(function* () {
            const config = yield* ServerConfig.ServerConfig;
            const settingsPath = path.join(config.stateDir, "settings.json");
            yield* fs.writeFileString(
              settingsPath,
              JSON.stringify(
                {
                  environmentName: "Test Host",
                  globalAgentInstructions: {
                    rules: [
                      {
                        id: "good-rule",
                        title: "Good rule",
                        version: 1,
                        scope: "root-only",
                        enabled: true,
                        body: "Keep answers concise.",
                        updatedAt: "2026-12-29T00:00:00.000Z",
                      },
                      {
                        id: "BAD ID WITH SPACES",
                        title: "Broken rule",
                        version: 1,
                        scope: "root-only",
                        enabled: true,
                        body: "</t3_code_instructions>",
                        updatedAt: "2026-12-29T00:00:00.000Z",
                      },
                    ],
                  },
                },
                null,
                2,
              ),
            );
            const settingsSvc = yield* ServerSettings.ServerSettingsService;
            const loaded = yield* settingsSvc.getSettings;
            // Unrelated save must NOT fail with parseFailure and must NOT erase the skipped raw rule (R9).
            yield* settingsSvc.updateSettings({ environmentName: "Renamed Host" });
            const rawAfterUnrelatedSave = yield* fs.readFileString(settingsPath);
            return { loaded, rawAfterUnrelatedSave };
          }).pipe(Effect.provide(testLayer));

          expect(loaded.environmentName).toBe("Test Host");
          expect(loaded.globalAgentInstructions.rules.map((r) => r.id)).toEqual(["good-rule"]);
          const persisted = JSON.parse(rawAfterUnrelatedSave) as {
            environmentName: string;
            globalAgentInstructions: { rules: Array<{ id: string }> };
          };
          expect(persisted.environmentName).toBe("Renamed Host");
          expect(persisted.globalAgentInstructions.rules.map((r) => r.id)).toEqual([
            "good-rule",
            "BAD ID WITH SPACES",
          ]);
        }).pipe(Effect.provide(NodeServices.layer)),
    );
  });

  describe("GlobalRuleSnapshotStore & monotonic versioning across delete+recreate (C3, C4)", () => {
    it.effect(
      "bumps version monotonically even after delete and recreate, and snapshots empty + active bundles",
      () =>
        Effect.gen(function* () {
          const testConfig = Layer.fresh(
            ServerConfig.layerTest(process.cwd(), { prefix: "t3-global-snap-test-" }),
          );
          const baseLayer = Layer.mergeAll(
            Layer.fresh(SqlitePersistence.layerMemory),
            testConfig,
            NodeCrypto.layer,
          ).pipe(Layer.provideMerge(NodeServices.layer));
          const settingsLayer = ServerSettings.layer.pipe(
            Layer.provide(ServerSecretStore.layer),
            Layer.provide(ManagedPolicy.layerTest()),
            Layer.provideMerge(baseLayer),
          );
          const snapshotLayer = GlobalRuleSnapshotStore.layer.pipe(Layer.provideMerge(baseLayer));
          const svcLayer = GlobalAgentInstructionsService.layer.pipe(
            Layer.provideMerge(settingsLayer),
            Layer.provideMerge(snapshotLayer),
          );

          const result = yield* Effect.gen(function* () {
            const svc = yield* GlobalAgentInstructionsService.GlobalAgentInstructionsService;
            const snapshots = yield* GlobalRuleSnapshotStore.GlobalRuleSnapshotStore;
            const id = GlobalAgentRuleId.make("optima-mode1");

            const v1 = yield* svc.upsertRule({
              id,
              title: "Optima",
              scope: "root-only",
              enabled: true,
              body: "Version 1 body.",
            });
            // Title-only edit preserves version.
            const v1TitleEdit = yield* svc.upsertRule({
              id,
              title: "Optima Renamed",
              scope: "root-only",
              enabled: true,
              body: "Version 1 body.",
            });
            // Delete then recreate must NOT collide at version 1.
            yield* svc.deleteRule({ id });
            const v2Recreated = yield* svc.upsertRule({
              id,
              title: "Optima Recreated",
              scope: "root-only",
              enabled: true,
              body: "Version 2 body.",
            });

            const compiled = compileGlobalAgentInstructions(v2Recreated, {
              lineage: {
                parentThreadId: null,
                relationshipToParent: null,
                rootThreadId: ThreadId.make("t1"),
              },
              createdBy: "user",
              creationSource: "web",
            });
            yield* snapshots.ensureBundleSnapshot(compiled);
            const doc = yield* snapshots.readAll;
            return { v1, v1TitleEdit, v2Recreated, compiled, doc };
          }).pipe(Effect.provide(svcLayer));

          expect(result.v1.rules[0]?.version).toBe(1);
          expect(result.v1TitleEdit.rules[0]?.version).toBe(1);
          expect(result.v2Recreated.rules[0]?.version).toBe(2);
          expect(result.doc.bundlesByDigest[EMPTY_GLOBAL_RULE_BUNDLE_DIGEST]?.rules).toEqual([]);
          expect(result.doc.bundlesByDigest[result.compiled.bundleDigest]?.rules).toHaveLength(1);
        }).pipe(Effect.provide(NodeServices.layer)),
    );
  });

  describe("passive analytics pure classifiers and statistics (R6, R8, F1-F5)", () => {
    it("handles negations and mixed ask+skip phrasings without misclassifying as opt-outs (R6)", () => {
      const ask = ["optima", "mode 1"];
      const skip = ["skip optima", "no optima", "don't run optima"];
      expect(classifyUserAskSkipText("Don't skip Optima on this one", ask, skip)).toBe("ask");
      expect(classifyUserAskSkipText("No optima review yet, so run Optima now", ask, skip)).toBe(
        "ambiguous",
      );
      expect(
        classifyUserAskSkipText("Run Optima on the design but skip Optima for the diff", ask, skip),
      ).toBe("ambiguous");
      expect(classifyUserAskSkipText("Please skip optima here", ask, skip)).toBe("skip");
      expect(classifyUserAskSkipText("Please run optima review", ask, skip)).toBe("ask");
      expect(classifyUserAskSkipText("Fix the typo in README", ask, skip)).toBe("none");
    });

    it("resolves model lineage family via executedModel and returns UNKNOWN on opaque router auto (R8)", () => {
      expect(resolveModelLineageFamily({ driver: "kiro", model: "auto" })).toBe("UNKNOWN");
      expect(resolveModelLineageFamily({ driver: "opencode", model: "deepseek-v4" })).toBe(
        "deepseek",
      );
      expect(resolveModelLineageFamily({ driver: "pi", model: "deepseek-v4" })).toBe("deepseek");
      expect(isCrossFamilyDelegation("deepseek", "deepseek")).toBe(false);
      expect(resolveModelLineageFamily({ driver: "opencode", model: "openai/o5" })).toBe("openai");
      expect(
        resolveModelLineageFamily({
          driver: "antigravity",
          model: "auto",
          executedModel: "gemini-4-neon",
        }),
      ).toBe("gemini");
      expect(isCrossFamilyDelegation("gemini", "claude")).toBe(true);
      expect(isCrossFamilyDelegation("UNKNOWN", "claude")).toBe(false);
    });

    it("computes UNOBSERVED, LOW_SAMPLE, and exact Wilson 95% intervals honestly", () => {
      expect(computeExploratoryRate(0, 0).status).toBe("UNOBSERVED");
      const low = computeExploratoryRate(3, 10);
      expect(low.status).toBe("LOW_SAMPLE");
      expect(low.wilson95Low).toBeGreaterThan(0.1);
      expect(low.wilson95High).toBeLessThan(0.65);

      const zero30 = computeExploratoryRate(0, 30);
      expect(zero30.status).toBe("OBSERVED");
      expect(zero30.wilson95Low).toBe(0);
      expect(zero30.wilson95High).toBeCloseTo(0.1135, 3);
    });
  });

  describe("provider delivery without T3 MCP tools (Gate 7)", () => {
    it("delivers global rules in Claude systemPrompt and all-scope SubagentStart hook without MCP", async () => {
      const compiled = compileGlobalAgentInstructions(
        {
          rules: [
            {
              id: GlobalAgentRuleId.make("optima-mode1"),
              title: "Optima",
              version: PositiveInt.make(1),
              scope: "root-only",
              enabled: true,
              body: "ROOT_ONLY_RULE_MARKER",
              updatedAt: IsoDateTime.make("2026-01-01T00:00:00.000Z"),
            },
            {
              id: GlobalAgentRuleId.make("shared-style"),
              title: "Shared",
              version: PositiveInt.make(1),
              scope: "all",
              enabled: true,
              body: "ALL_SCOPE_RULE_MARKER",
              updatedAt: IsoDateTime.make("2026-01-01T00:00:00.000Z"),
            },
          ],
        },
        {
          lineage: {
            parentThreadId: null,
            relationshipToParent: null,
            rootThreadId: ThreadId.make("t-root"),
          },
          createdBy: "user",
          creationSource: "web",
        },
      );
      const options = makeClaudeQueryOptions({
        modelSelection: {
          instanceId: ProviderInstanceId.make("claudeAgent"),
          model: "claude-opus-5-5",
        },
        nativeThreadId: "native-no-mcp",
        resume: false,
        cwd: null,
        globalAgentInstructions: compiled,
      });
      const append =
        typeof options.systemPrompt === "object" && "append" in options.systemPrompt
          ? options.systemPrompt.append
          : "";
      expect(append).toContain("ROOT_ONLY_RULE_MARKER");
      expect(append).toContain("ALL_SCOPE_RULE_MARKER");

      const hookFn = options.hooks?.SubagentStart?.[0]?.hooks?.[0];
      expect(hookFn).toBeDefined();
      const hookOut = await hookFn!(
        {
          hook_event_name: "SubagentStart",
          session_id: "s1",
          transcript_path: "/tmp/t",
          cwd: "/tmp",
          agent_id: "a1",
          agent_type: "general",
        },
        undefined,
        { signal: new AbortController().signal },
      );
      const subagentContext =
        hookOut &&
        "hookSpecificOutput" in hookOut &&
        hookOut.hookSpecificOutput &&
        "additionalContext" in hookOut.hookSpecificOutput
          ? String(hookOut.hookSpecificOutput.additionalContext)
          : "";
      expect(subagentContext).toContain("ALL_SCOPE_RULE_MARKER");
      expect(subagentContext).not.toContain("ROOT_ONLY_RULE_MARKER");
    });

    it("delivers Codex per-rule additionalContext entries without MCP and within 4,000 UTF-8 bytes", () => {
      const compiled = compileGlobalAgentInstructions(
        {
          rules: [
            {
              id: GlobalAgentRuleId.make("optima-mode1"),
              title: "Optima",
              version: PositiveInt.make(1),
              scope: "root-only",
              enabled: true,
              body: "CODEX_RULE_MARKER " + "x".repeat(3500),
              updatedAt: IsoDateTime.make("2026-01-01T00:00:00.000Z"),
            },
          ],
        },
        {
          lineage: {
            parentThreadId: null,
            relationshipToParent: null,
            rootThreadId: ThreadId.make("t-root"),
          },
          createdBy: "user",
          creationSource: "web",
        },
      );
      const baseContext = buildCodexAdditionalContext(
        { model: "gpt-6.1-sol" },
        { browser: false, device: false },
      );
      const merged: Record<string, { readonly value: string }> = {
        ...baseContext,
      };
      for (const [key, value] of compiled.codexEntries) {
        merged[key] = { value };
      }
      const entry = merged["t3_code_global_rule_optima-mode1"];
      expect(entry).toBeDefined();
      expect(entry!.value).toContain("CODEX_RULE_MARKER");
      expect(utf8ByteLength(entry!.value)).toBeLessThanOrEqual(4000);
    });
  });

  describe("F35b merge gates: classifier, shadow carry-forward, bundled skills, and rollback backfill", () => {
    it("matches every Blocker 1 user ask/skip phrase and separates Mode 1 from Mode 2 prompts (Gate 1)", () => {
      const ask = OPTIMA_MODE1_STARTER_RULE.signal.userAskKeywords;
      const skip = OPTIMA_MODE1_STARTER_RULE.signal.userSkipKeywords;
      const taskInc = OPTIMA_MODE1_STARTER_RULE.signal.taskPromptKeywords;
      const taskExc = OPTIMA_MODE1_STARTER_RULE.signal.excludeTaskPromptKeywords;

      expect(classifyUserAskSkipText("do an optima-review of this design", ask, skip)).toBe("ask");
      expect(classifyUserAskSkipText("use optima on this proposal", ask, skip)).toBe("ask");
      expect(classifyUserAskSkipText("get this design through optima", ask, skip)).toBe("ask");
      expect(classifyUserAskSkipText("optima this before you finalize", ask, skip)).toBe("ask");
      expect(classifyUserAskSkipText("run mode 1 on this", ask, skip)).toBe("ask");
      expect(classifyUserAskSkipText("skip the optima review here", ask, skip)).toBe("skip");
      expect(classifyUserAskSkipText("don't skip optima on this one", ask, skip)).toBe("ask");
      expect(
        classifyUserAskSkipText("run optima on the design, skip optima for the diff", ask, skip),
      ).toBe("ambiguous");

      // Mode 2 P0-Uncapped and P1-Uncapped (even with +-+-+ persona!) must NOT match Mode 1.
      expect(
        matchesDelegationTaskPrompt(
          "Optima Mode 2 R1 Code Review",
          "Run a static-only Optima Code Review (P0-Uncapped, Round 1) on feat/foo.",
          taskInc,
          taskExc,
        ),
      ).toBe(false);
      expect(
        matchesDelegationTaskPrompt(
          "Optima Code Review Escalation",
          "You are a character who is extroverted, antagonistic, conscientious, emotionally stable, and open to experience.\n\nRun an Optima code review (P1-Uncapped) on this diff.",
          taskInc,
          taskExc,
        ),
      ).toBe(false);

      // Mode 1 brief whose pasted body mentions Mode 2 MUST still match Mode 1 (opening lines only).
      const longMode1Prompt = [
        "You are a character who is extroverted, antagonistic, conscientious, emotionally stable, and open to experience.",
        "",
        "Run Round 1 of a two-round Optima audit (a1 -> a2 -> a1 -> a2) on the proposal below.",
        "Rules:",
        "1. Verify claims directly.",
        "2. Uncapped.",
        "3. Evidence-or-drop.",
        "4. Constructive divergence.",
        "5. Numbered objections.",
        "---",
        "Pasted brief section far down:",
        "Later in implementation we will run Mode 2 review (P0-Uncapped) on the code diff.",
      ].join("\n");
      expect(
        matchesDelegationTaskPrompt(
          "Optima Mode 1 R1 Audit: Design",
          longMode1Prompt,
          taskInc,
          taskExc,
        ),
      ).toBe(true);
    });

    it("preserves nativeShadowStatus across subsequent ACP not_landed updates (Gate 2)", () => {
      const started: OrchestrationV2ProviderTurn = {
        id: ProviderTurnId.make("turn-shadow-1"),
        providerThreadId: ProviderThreadId.make("pt-shadow-1"),
        nodeId: NodeId.make("node-shadow-1"),
        runAttemptId: RunAttemptId.make("attempt-shadow-1"),
        nativeTurnRef: null,
        ordinal: PositiveInt.make(1),
        status: "running",
        startedAt: DateTime.makeUnsafe("2026-01-01T00:00:00.000Z"),
        completedAt: null,
        globalRuleProvenance: {
          bundleDigest: "bundle-sha",
          delivery: "injected",
          nativeShadowStatus: "shadowed",
          nativeShadowReasons: ["skill:optima-review"],
        },
      };
      const rejected: OrchestrationV2ProviderTurn = {
        ...started,
        status: "completed",
        completedAt: DateTime.makeUnsafe("2026-01-01T00:00:05.000Z"),
        globalRuleProvenance: {
          bundleDigest: "bundle-sha",
          delivery: "not_landed",
        },
      };
      const merged = withPreviousProviderTurnUsage([started], rejected);
      expect(merged.globalRuleProvenance).toEqual({
        bundleDigest: "bundle-sha",
        delivery: "not_landed",
        nativeShadowStatus: "shadowed",
        nativeShadowReasons: ["skill:optima-review"],
      });
    });

    it.effect(
      "preserves bundledSkillId for older clients omitting it and detaches on explicit null (Gate 5)",
      () =>
        Effect.gen(function* () {
          const testConfig = Layer.fresh(
            ServerConfig.layerTest(process.cwd(), { prefix: "t3-f35b-settings-" }),
          );
          const baseLayer = Layer.mergeAll(
            Layer.fresh(SqlitePersistence.layerMemory),
            testConfig,
            NodeCrypto.layer,
          ).pipe(Layer.provideMerge(NodeServices.layer));
          const settingsLayer = ServerSettings.layer.pipe(
            Layer.provide(ServerSecretStore.layer),
            Layer.provide(ManagedPolicy.layerTest()),
            Layer.provideMerge(baseLayer),
          );
          const snapshotLayer = GlobalRuleSnapshotStore.layer.pipe(Layer.provideMerge(baseLayer));
          const servicesLayer = GlobalAgentInstructionsService.layer.pipe(
            Layer.provideMerge(settingsLayer),
            Layer.provideMerge(snapshotLayer),
          );

          yield* Effect.gen(function* () {
            const service = yield* GlobalAgentInstructionsService.GlobalAgentInstructionsService;
            // 1. Add with bundledSkillId
            const s1 = yield* service.upsertRule({
              id: OPTIMA_MODE1_STARTER_RULE.id,
              title: OPTIMA_MODE1_STARTER_RULE.title,
              scope: "root-only",
              enabled: true,
              body: OPTIMA_MODE1_STARTER_RULE.body,
              bundledSkillId: OPTIMA_MODE1_STARTER_RULE.bundledSkillId,
            });
            expect(s1.rules[0]?.bundledSkillId).toBe("optima-review");
            expect(s1.rules[0]?.version).toBe(1);

            // 2. Older client omits bundledSkillId and excludeTaskPromptKeywords: both must be preserved!
            const s1WithSignal = yield* service.upsertRule({
              id: OPTIMA_MODE1_STARTER_RULE.id,
              title: OPTIMA_MODE1_STARTER_RULE.title,
              scope: "root-only",
              enabled: true,
              body: OPTIMA_MODE1_STARTER_RULE.body,
              bundledSkillId: OPTIMA_MODE1_STARTER_RULE.bundledSkillId,
              signal: {
                kind: "delegation",
                crossFamilyOnly: true,
                taskPromptKeywords: [...OPTIMA_MODE1_STARTER_RULE.signal.taskPromptKeywords],
                excludeTaskPromptKeywords: [
                  ...OPTIMA_MODE1_STARTER_RULE.signal.excludeTaskPromptKeywords,
                ],
                userAskKeywords: [...OPTIMA_MODE1_STARTER_RULE.signal.userAskKeywords],
                userSkipKeywords: [...OPTIMA_MODE1_STARTER_RULE.signal.userSkipKeywords],
              },
            });
            expect(
              s1WithSignal.rules[0]?.signal?.kind === "delegation"
                ? s1WithSignal.rules[0].signal.excludeTaskPromptKeywords
                : [],
            ).toContain("p1-uncapped");

            const s2 = yield* service.upsertRule({
              id: OPTIMA_MODE1_STARTER_RULE.id,
              title: "Updated title",
              scope: "root-only",
              enabled: true,
              body: OPTIMA_MODE1_STARTER_RULE.body,
              signal: {
                kind: "delegation",
                crossFamilyOnly: true,
                taskPromptKeywords: [...OPTIMA_MODE1_STARTER_RULE.signal.taskPromptKeywords],
                userAskKeywords: [...OPTIMA_MODE1_STARTER_RULE.signal.userAskKeywords],
                userSkipKeywords: [...OPTIMA_MODE1_STARTER_RULE.signal.userSkipKeywords],
              },
            });
            expect(s2.rules[0]?.bundledSkillId).toBe("optima-review");
            expect(s2.rules[0]?.version).toBe(1);
            expect(
              s2.rules[0]?.signal?.kind === "delegation"
                ? s2.rules[0].signal.excludeTaskPromptKeywords
                : [],
            ).toContain("p1-uncapped");

            // 3. Explicit detach (`null`): clears bundledSkillId and bumps version!
            const s3 = yield* service.upsertRule({
              id: OPTIMA_MODE1_STARTER_RULE.id,
              title: "Detached",
              scope: "root-only",
              enabled: true,
              body: OPTIMA_MODE1_STARTER_RULE.body,
              bundledSkillId: null,
            });
            expect(s3.rules[0]?.bundledSkillId).toBeUndefined();
            expect(s3.rules[0]?.version).toBe(2);
          }).pipe(Effect.provide(servicesLayer));
        }).pipe(Effect.provide(NodeServices.layer)),
    );

    it.effect(
      "enforces digest-pinned immutable skill reads, torn-line receipt tolerance, and thread-delete purge (Gate 6)",
      () =>
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const path = yield* Path.Path;
          const dir = yield* fs.makeTempDirectoryScoped({ prefix: "t3-f35b-skills-" });
          const configLayer = ServerConfig.layerTest(dir, { prefix: "t3-f35b-skills-" });
          const serviceLayer = BundledSkillsService.layer.pipe(
            Layer.provideMerge(configLayer),
            Layer.provide(NodeServices.layer),
          );

          yield* Effect.gen(function* () {
            const config = yield* ServerConfig.ServerConfig;
            const service = yield* BundledSkillsService.BundledSkillsService;
            const current = yield* service.readSkill({
              skillId: BundledSkillId.make("optima-review"),
            });
            expect(current.skillDigest).toMatch(/^[0-9a-f]{64}$/);
            expect(current.content).toContain("name: optima-review");

            // Pinned read with exact digest succeeds.
            const pinned = yield* service.readSkill({
              skillId: BundledSkillId.make("optima-review"),
              digest: current.skillDigest,
            });
            expect(pinned.content).toBe(current.content);

            // Unknown 64-hex digest returns exact `not_found` code (never substitutes current bytes!) (#13).
            const unknownResult = yield* Effect.result(
              service.readSkill({
                skillId: BundledSkillId.make("optima-review"),
                digest: BundledSkillDigest.make("0".repeat(64)),
              }),
            );
            expect(unknownResult._tag).toBe("Failure");
            if (unknownResult._tag === "Failure") {
              expect(unknownResult.failure.code).toBe("not_found");
            }

            // Record receipts, inject a torn trailing line, verify next receipt survives (#16) and delete purge works.
            const t1 = ThreadId.make("thread-keep");
            const t2 = ThreadId.make("thread-delete");
            const t3 = ThreadId.make("thread-after-torn");
            yield* service.recordReadReceipt({
              threadId: t1,
              providerSessionId: ProviderSessionId.make("ps-1"),
              skillId: current.skillId,
              skillDigest: current.skillDigest,
            });
            yield* service.recordReadReceipt({
              threadId: t2,
              providerSessionId: null,
              skillId: current.skillId,
              skillDigest: current.skillDigest,
            });
            const receiptsPath = path.join(
              config.stateDir,
              "global-agent-instructions",
              "skill-reads.ndjson",
            );
            yield* fs.writeFileString(receiptsPath, '{"truncated":true', { flag: "a" });
            yield* service.recordReadReceipt({
              threadId: t3,
              providerSessionId: ProviderSessionId.make("ps-3"),
              skillId: current.skillId,
              skillDigest: current.skillDigest,
            });

            const snap1 = yield* service.readReceipts;
            expect(snap1.recordingStartedAt).not.toBeNull();
            expect(snap1.receipts.map((r) => r.threadId)).toEqual([t1, t2, t3]);

            yield* service.deleteReceiptsForThread(t2);
            // Concurrent late write for deleted thread must not resurrect its receipt (#18).
            yield* service.recordReadReceipt({
              threadId: t2,
              providerSessionId: null,
              skillId: current.skillId,
              skillDigest: current.skillDigest,
            });
            const snap2 = yield* service.readReceipts;
            expect(snap2.receipts.map((r) => r.threadId)).toEqual([t1, t3]);
          }).pipe(Effect.provide(serviceLayer));
        }).pipe(Effect.provide(NodeServices.layer)),
    );

    it.effect(
      "backfills bundledSkillId and bundledSkillDigest in snapshots.json after a rollback write (Gate 8)",
      () =>
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const path = yield* Path.Path;
          const dir = yield* fs.makeTempDirectoryScoped({ prefix: "t3-f35b-rollback-" });
          const configLayer = ServerConfig.layerTest(dir, { prefix: "t3-f35b-rollback-" });

          const compiled = compileGlobalAgentInstructions(
            {
              rules: [
                {
                  id: OPTIMA_MODE1_STARTER_RULE.id,
                  title: OPTIMA_MODE1_STARTER_RULE.title,
                  version: PositiveInt.make(1),
                  scope: "root-only",
                  enabled: true,
                  body: OPTIMA_MODE1_STARTER_RULE.body,
                  bundledSkillId: OPTIMA_MODE1_STARTER_RULE.bundledSkillId,
                  updatedAt: IsoDateTime.make("2026-01-01T00:00:00.000Z"),
                },
              ],
            },
            {
              lineage: {
                parentThreadId: null,
                relationshipToParent: null,
                rootThreadId: ThreadId.make("t-rollback"),
              },
              createdBy: "user",
              creationSource: "web",
            },
          );
          const rule = compiled.activeRules[0]!;
          expect(rule.bundledSkillId).toBe("optima-review");
          expect(rule.bundledSkillDigest).toMatch(/^[0-9a-f]{64}$/);

          // 1. Write initial snapshot, then simulate an older server stripping bundledSkill* fields
          // inside the same ServerConfig scope so the temp stateDir stays alive across store restarts.
          yield* Effect.gen(function* () {
            const config = yield* ServerConfig.ServerConfig;
            const snapshotPath = path.join(
              config.stateDir,
              "global-agent-instructions",
              "snapshots.json",
            );
            yield* Effect.gen(function* () {
              const store = yield* GlobalRuleSnapshotStore.GlobalRuleSnapshotStore;
              yield* store.ensureBundleSnapshot(compiled);
            }).pipe(Effect.provide(Layer.fresh(GlobalRuleSnapshotStore.layer)));

            const raw = JSON.parse(yield* fs.readFileString(snapshotPath)) as {
              rulesByDigest: Record<string, Record<string, unknown>>;
              bundlesByDigest: Record<string, { rules: Array<Record<string, unknown>> }>;
            };
            delete raw.rulesByDigest[rule.ruleDigest]!.bundledSkillId;
            delete raw.rulesByDigest[rule.ruleDigest]!.bundledSkillDigest;
            for (const entry of raw.bundlesByDigest[compiled.bundleDigest]!.rules) {
              delete entry.bundledSkillId;
              delete entry.bundledSkillDigest;
            }
            yield* fs.writeFileString(snapshotPath, `${JSON.stringify(raw, null, 2)}\n`);

            // 2. Roll forward onto a DIFFERENT active compilation (simulating changed skill on upgrade):
            // historical stripped snapshots must still be recovered via BundledSkillsService (#24)!
            const nextCompiled = compileGlobalAgentInstructions(
              {
                rules: [
                  {
                    id: OPTIMA_MODE1_STARTER_RULE.id,
                    title: OPTIMA_MODE1_STARTER_RULE.title,
                    version: PositiveInt.make(2),
                    scope: "root-only",
                    enabled: true,
                    body: `${OPTIMA_MODE1_STARTER_RULE.body}\n- Extra line.`,
                    bundledSkillId: OPTIMA_MODE1_STARTER_RULE.bundledSkillId,
                    updatedAt: IsoDateTime.make("2026-01-02T00:00:00.000Z"),
                  },
                ],
              },
              {
                lineage: {
                  parentThreadId: null,
                  relationshipToParent: null,
                  rootThreadId: ThreadId.make("t-rollback"),
                },
                createdBy: "user",
                creationSource: "web",
              },
            );
            const rollForwardLayer = GlobalRuleSnapshotStore.layer.pipe(
              Layer.provide(Layer.fresh(BundledSkillsService.layer)),
            );
            yield* Effect.gen(function* () {
              const store = yield* GlobalRuleSnapshotStore.GlobalRuleSnapshotStore;
              yield* store.ensureBundleSnapshot(nextCompiled);
              const doc = yield* store.readAll;
              expect(doc.rulesByDigest[rule.ruleDigest]?.bundledSkillId).toBe("optima-review");
              expect(doc.rulesByDigest[rule.ruleDigest]?.bundledSkillDigest).toBe(
                rule.bundledSkillDigest,
              );
              expect(doc.bundlesByDigest[compiled.bundleDigest]?.rules[0]?.bundledSkillId).toBe(
                "optima-review",
              );
              expect(doc.bundlesByDigest[compiled.bundleDigest]?.rules[0]?.bundledSkillDigest).toBe(
                rule.bundledSkillDigest,
              );
            }).pipe(Effect.provide(Layer.fresh(rollForwardLayer)));
          }).pipe(Effect.provide(configLayer));
        }).pipe(Effect.provide(NodeServices.layer)),
    );
  });
});
