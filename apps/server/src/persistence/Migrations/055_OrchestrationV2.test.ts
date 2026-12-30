import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";

import { migrationEntries, runMigrations } from "../Migrations.ts";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";

const layer = it.layer(Layer.mergeAll(NodeSqliteClient.layer({ filename: ":memory:" })));

layer("055_OrchestrationV2", (it) => {
  it.effect("keeps the fork continuation stable without reinstalling retired migrations", () =>
    Effect.sync(() => {
      assert.deepStrictEqual(
        migrationEntries.map(([id]) => id),
        Array.from({ length: 215 }, (_, index) => index + 1).filter(
          (id) => (id < 43 || id > 49) && (id < 70 || id > 78),
        ),
      );
    }),
  );

  it.effect("upgrades released fork schema 67 through the latest migrations", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* runMigrations({ toMigrationInclusive: 67 });

      const executed = yield* runMigrations();
      assert.deepStrictEqual(executed, [
        [68, "OrchestrationV2"],
        [69, "RemoveRedundantProjectionIndexes"],
        [79, "ScheduledTaskWebhooks"],
        [80, "WebhookRelayDeliveries"],
        [81, "McpAppModelContext"],
        [82, "ThreadSnapshotWindowIndexes"],
        [83, "RetireBoardAndCollective"],
        [84, "PullRequestReviewGuides"],
        [85, "PublishedResponseActivityIndex"],
        [86, "ThreadFailureLookupIndex"],
        [87, "DropUnusedV1Projections"],
        [88, "CanonicalizeThreadPullRequestLinks"],
        [89, "CodexUsageNativeTurnIndex"],
        [90, "RepairClientSettlementTimestamps"],
        [91, "WebhookDedupe"],
        [92, "ShellStopRequestIndex"],
        [93, "ThreadMessageSearch"],
        [94, "PeerLinks"],
        [95, "PeerLinkFence"],
        [96, "WaitingLinkRequestIndex"],
        [97, "ActiveTurnItemIndexes"],
        [98, "ExcludeAttachmentPlaceholdersFromSearch"],
        [99, "SubagentDeliveryState"],
        [100, "ProjectionProjectsPinArchive"],
        [101, "RepairBooleanSettledOverride"],
        [102, "DropOrchestrationEventCorrelationIndex"],
        [103, "DelegatedRecoveryIndexes"],
        [104, "ScheduledTaskThreadMode"],
        [105, "ProjectionMessageSearchText"],
        [106, "TurnItemConversationIndex"],
        [107, "CommandReadIndexes"],
        [108, "LastExecutedRunIndex"],
        [109, "TurnItemCounts"],
        [110, "QueuedTurnInputIndex"],
        [111, "ProjectionProjectsCustomTitle"],
        [112, "TurnItemTypeStatusIndex"],
        [113, "ShellThreadReadIndexes"],
        [114, "AuthConnectDevices"],
        [115, "AuthConnectDeniedRequests"],
        [116, "QueuedTurnInputIndexJsonValid"],
        [117, "ProviderTurnAttemptIndex"],
        [118, "TurnItemMessageOrdinalIndex"],
        [119, "TurnItemInlineWorkOutput"],
        [120, "RepairStaleTitleRegeneration"],
        [121, "IssueTrackerBindings"],
        [122, "ActiveShellIndexIndexes"],
        [123, "BackgroundRecoveryIndexes"],
        [124, "TurnStartReadIndexes"],
        [125, "DelegatedTaskReadIndexes"],
        [126, "ThreadItemCounts"],
        [127, "IssueTrackerAdditionalScopes"],
        [128, "ProjectionProjectsTrackedFolders"],
        [129, "TaskFolders"],
        [130, "WorktreePathKeyIndex"],
        [131, "DeferredSlashCommandIndex"],
        [132, "AgentFeedback"],
        [133, "IssueTrackerAccounts"],
        [134, "Workflows"],
        [135, "SupersededRunAttemptIndex"],
        [136, "LayoutCommandApprovals"],
        [137, "WorkflowSkippedRuns"],
        [138, "WorkflowRunIndexes"],
        [139, "WorkflowRunTags"],
        [140, "ForkHistoryMembership"],
        [141, "WorkflowMailSender"],
        [142, "WorkflowPools"],
        [143, "WorkflowRunSubject"],
        [144, "PeerLinkReachabilityErrors"],
        [145, "AgentFeedbackErrorCode"],
        [146, "WorkflowOpenedRunReceipts"],
        [147, "WorkflowRunTagIndex"],
        [148, "PullRequestThreadIndex"],
        [149, "WorkflowRunReferenceLookup"],
        [150, "ScheduledTaskPendingOutcome"],
        [151, "ScheduledRunPromptIndex"],
        [152, "RunRestartContinuationIndex"],
        [153, "PendingSettleScripts"],
        [154, "CleanMessageSearchIndex"],
        [155, "WorkflowRunResultPreviews"],
        [156, "DropCommandReceiptSequenceIndex"],
        [157, "StripStoredToolOutputImageBytes"],
        [158, "RefreshLinkLabelSearchText"],
        [159, "ScheduledTaskGateScript"],
        [160, "DropUnusedNodeAndTurnItemIndexes"],
        [161, "EffectClaimIndex"],
        [162, "ActiveShellIndexDelegatedFrom"],
        [163, "TurnItemFoldPlanningIndexes"],
        [164, "LimitRecoveryWakeIndex"],
        [165, "PendingHandoffIndex"],
        [166, "ThreadWorktreeLookupIndex"],
        [167, "IssueThreadIndex"],
        [168, "ScheduledTaskSendMode"],
        [169, "SubagentResultTransferIndex"],
        [170, "EffectOutboxPruneIndex"],
        [171, "WorkflowStepThreadIndex"],
        [172, "HomeWidgets"],
        [173, "HomeWidgetInlineWorkOutput"],
        [174, "ActiveThreadGroupIndex"],
        [175, "WebhookTaskDueIndex"],
        [176, "GuestShareLookupIndex"],
        [177, "RunUpdatedEventIndex"],
        [178, "WorkflowRunsByWorkflowIndex"],
        [179, "WorkflowExpiryIndexes"],
        [180, "WorkflowRunningStepIndex"],
        [181, "FreshContextRunIndex"],
        [182, "WorkflowRunsParentWaitIndex"],
        [183, "LiveRunForkIndex"],
        [184, "ProjectSettledThreadsIndex"],
        [185, "TimelineHistoryReadIndexes"],
        [186, "LegacyCommandReceiptsIndex"],
        [187, "ThreadMessageCjkSearch"],
        [188, "ProviderThreadNativeIdIndex"],
        [189, "ProviderTurnUsageIndex"],
        [190, "PendingMergeBackTransferIndex"],
        [191, "RemoteDelegatedTaskIndex"],
        [192, "TurnPlanningIndexes"],
        [193, "LiveWindowReadIndexes"],
        [194, "TaskFolderBaseBranch"],
        [195, "DeletedThreadWorktreeIndex"],
        [196, "PullRequestWatchCandidateIndex"],
        [197, "RemoteResultIndex"],
        [198, "DeletedThreadIndex"],
        [199, "RunProviderInstanceIndex"],
        [200, "WorkflowStepThreadIndexes"],
        [201, "ProviderAutoUpdateReleases"],
        [202, "ScheduledTaskCreatedFrom"],
        [203, "ContextHandoffWindowIndex"],
        [204, "ScopedMessageSearchThreadTriggers"],
        [205, "RefreshEscapeSearchText"],
        [206, "WorkflowStepMessage"],
        [207, "DeletedThreadCleanupClaims"],
        [208, "LatestAuthoredMessageIndex"],
        [209, "FewerEventIndexWrites"],
        [210, "ResumingMessageIndex"],
        [211, "RunningNativeSubagentIndex"],
        [212, "RefreshMultilineInlineCodeSearchText"],
        [213, "SharedSessionSubagentIndexes"],
        [214, "LaunchNotices"],
        [215, "SubagentThreadIndex"],
      ]);
      assert.deepStrictEqual(yield* runMigrations(), []);

      const migrations = yield* sql<{
        readonly migration_id: number;
        readonly name: string;
      }>`
        SELECT migration_id, name
        FROM effect_sql_migrations
        WHERE migration_id >= 60
        ORDER BY migration_id
      `;
      assert.deepStrictEqual(migrations, [
        { migration_id: 60, name: "ProjectionThreadBranchPullRequest" },
        { migration_id: 61, name: "ProjectionThreadsActiveOrderKey" },
        { migration_id: 62, name: "ProjectionThreadPullRequests" },
        { migration_id: 63, name: "ProjectionThreadMessageContext" },
        { migration_id: 64, name: "ProjectionThreadTitleState" },
        { migration_id: 65, name: "PullRequestFilesViewed" },
        { migration_id: 66, name: "ProjectionThreadsAutoSettleDisabledAt" },
        { migration_id: 67, name: "ProjectionThreadCreationSurface" },
        { migration_id: 68, name: "OrchestrationV2" },
        { migration_id: 69, name: "RemoveRedundantProjectionIndexes" },
        { migration_id: 79, name: "ScheduledTaskWebhooks" },
        { migration_id: 80, name: "WebhookRelayDeliveries" },
        { migration_id: 81, name: "McpAppModelContext" },
        { migration_id: 82, name: "ThreadSnapshotWindowIndexes" },
        { migration_id: 83, name: "RetireBoardAndCollective" },
        { migration_id: 84, name: "PullRequestReviewGuides" },
        { migration_id: 85, name: "PublishedResponseActivityIndex" },
        { migration_id: 86, name: "ThreadFailureLookupIndex" },
        { migration_id: 87, name: "DropUnusedV1Projections" },
        { migration_id: 88, name: "CanonicalizeThreadPullRequestLinks" },
        { migration_id: 89, name: "CodexUsageNativeTurnIndex" },
        { migration_id: 90, name: "RepairClientSettlementTimestamps" },
        { migration_id: 91, name: "WebhookDedupe" },
        { migration_id: 92, name: "ShellStopRequestIndex" },
        { migration_id: 93, name: "ThreadMessageSearch" },
        { migration_id: 94, name: "PeerLinks" },
        { migration_id: 95, name: "PeerLinkFence" },
        { migration_id: 96, name: "WaitingLinkRequestIndex" },
        { migration_id: 97, name: "ActiveTurnItemIndexes" },
        { migration_id: 98, name: "ExcludeAttachmentPlaceholdersFromSearch" },
        { migration_id: 99, name: "SubagentDeliveryState" },
        { migration_id: 100, name: "ProjectionProjectsPinArchive" },
        { migration_id: 101, name: "RepairBooleanSettledOverride" },
        { migration_id: 102, name: "DropOrchestrationEventCorrelationIndex" },
        { migration_id: 103, name: "DelegatedRecoveryIndexes" },
        { migration_id: 104, name: "ScheduledTaskThreadMode" },
        { migration_id: 105, name: "ProjectionMessageSearchText" },
        { migration_id: 106, name: "TurnItemConversationIndex" },
        { migration_id: 107, name: "CommandReadIndexes" },
        { migration_id: 108, name: "LastExecutedRunIndex" },
        { migration_id: 109, name: "TurnItemCounts" },
        { migration_id: 110, name: "QueuedTurnInputIndex" },
        { migration_id: 111, name: "ProjectionProjectsCustomTitle" },
        { migration_id: 112, name: "TurnItemTypeStatusIndex" },
        { migration_id: 113, name: "ShellThreadReadIndexes" },
        { migration_id: 114, name: "AuthConnectDevices" },
        { migration_id: 115, name: "AuthConnectDeniedRequests" },
        { migration_id: 116, name: "QueuedTurnInputIndexJsonValid" },
        { migration_id: 117, name: "ProviderTurnAttemptIndex" },
        { migration_id: 118, name: "TurnItemMessageOrdinalIndex" },
        { migration_id: 119, name: "TurnItemInlineWorkOutput" },
        { migration_id: 120, name: "RepairStaleTitleRegeneration" },
        { migration_id: 121, name: "IssueTrackerBindings" },
        { migration_id: 122, name: "ActiveShellIndexIndexes" },
        { migration_id: 123, name: "BackgroundRecoveryIndexes" },
        { migration_id: 124, name: "TurnStartReadIndexes" },
        { migration_id: 125, name: "DelegatedTaskReadIndexes" },
        { migration_id: 126, name: "ThreadItemCounts" },
        { migration_id: 127, name: "IssueTrackerAdditionalScopes" },
        { migration_id: 128, name: "ProjectionProjectsTrackedFolders" },
        { migration_id: 129, name: "TaskFolders" },
        { migration_id: 130, name: "WorktreePathKeyIndex" },
        { migration_id: 131, name: "DeferredSlashCommandIndex" },
        { migration_id: 132, name: "AgentFeedback" },
        { migration_id: 133, name: "IssueTrackerAccounts" },
        { migration_id: 134, name: "Workflows" },
        { migration_id: 135, name: "SupersededRunAttemptIndex" },
        { migration_id: 136, name: "LayoutCommandApprovals" },
        { migration_id: 137, name: "WorkflowSkippedRuns" },
        { migration_id: 138, name: "WorkflowRunIndexes" },
        { migration_id: 139, name: "WorkflowRunTags" },
        { migration_id: 140, name: "ForkHistoryMembership" },
        { migration_id: 141, name: "WorkflowMailSender" },
        { migration_id: 142, name: "WorkflowPools" },
        { migration_id: 143, name: "WorkflowRunSubject" },
        { migration_id: 144, name: "PeerLinkReachabilityErrors" },
        { migration_id: 145, name: "AgentFeedbackErrorCode" },
        { migration_id: 146, name: "WorkflowOpenedRunReceipts" },
        { migration_id: 147, name: "WorkflowRunTagIndex" },
        { migration_id: 148, name: "PullRequestThreadIndex" },
        { migration_id: 149, name: "WorkflowRunReferenceLookup" },
        { migration_id: 150, name: "ScheduledTaskPendingOutcome" },
        { migration_id: 151, name: "ScheduledRunPromptIndex" },
        { migration_id: 152, name: "RunRestartContinuationIndex" },
        { migration_id: 153, name: "PendingSettleScripts" },
        { migration_id: 154, name: "CleanMessageSearchIndex" },
        { migration_id: 155, name: "WorkflowRunResultPreviews" },
        { migration_id: 156, name: "DropCommandReceiptSequenceIndex" },
        { migration_id: 157, name: "StripStoredToolOutputImageBytes" },
        { migration_id: 158, name: "RefreshLinkLabelSearchText" },
        { migration_id: 159, name: "ScheduledTaskGateScript" },
        { migration_id: 160, name: "DropUnusedNodeAndTurnItemIndexes" },
        { migration_id: 161, name: "EffectClaimIndex" },
        { migration_id: 162, name: "ActiveShellIndexDelegatedFrom" },
        { migration_id: 163, name: "TurnItemFoldPlanningIndexes" },
        { migration_id: 164, name: "LimitRecoveryWakeIndex" },
        { migration_id: 165, name: "PendingHandoffIndex" },
        { migration_id: 166, name: "ThreadWorktreeLookupIndex" },
        { migration_id: 167, name: "IssueThreadIndex" },
        { migration_id: 168, name: "ScheduledTaskSendMode" },
        { migration_id: 169, name: "SubagentResultTransferIndex" },
        { migration_id: 170, name: "EffectOutboxPruneIndex" },
        { migration_id: 171, name: "WorkflowStepThreadIndex" },
        { migration_id: 172, name: "HomeWidgets" },
        { migration_id: 173, name: "HomeWidgetInlineWorkOutput" },
        { migration_id: 174, name: "ActiveThreadGroupIndex" },
        { migration_id: 175, name: "WebhookTaskDueIndex" },
        { migration_id: 176, name: "GuestShareLookupIndex" },
        { migration_id: 177, name: "RunUpdatedEventIndex" },
        { migration_id: 178, name: "WorkflowRunsByWorkflowIndex" },
        { migration_id: 179, name: "WorkflowExpiryIndexes" },
        { migration_id: 180, name: "WorkflowRunningStepIndex" },
        { migration_id: 181, name: "FreshContextRunIndex" },
        { migration_id: 182, name: "WorkflowRunsParentWaitIndex" },
        { migration_id: 183, name: "LiveRunForkIndex" },
        { migration_id: 184, name: "ProjectSettledThreadsIndex" },
        { migration_id: 185, name: "TimelineHistoryReadIndexes" },
        { migration_id: 186, name: "LegacyCommandReceiptsIndex" },
        { migration_id: 187, name: "ThreadMessageCjkSearch" },
        { migration_id: 188, name: "ProviderThreadNativeIdIndex" },
        { migration_id: 189, name: "ProviderTurnUsageIndex" },
        { migration_id: 190, name: "PendingMergeBackTransferIndex" },
        { migration_id: 191, name: "RemoteDelegatedTaskIndex" },
        { migration_id: 192, name: "TurnPlanningIndexes" },
        { migration_id: 193, name: "LiveWindowReadIndexes" },
        { migration_id: 194, name: "TaskFolderBaseBranch" },
        { migration_id: 195, name: "DeletedThreadWorktreeIndex" },
        { migration_id: 196, name: "PullRequestWatchCandidateIndex" },
        { migration_id: 197, name: "RemoteResultIndex" },
        { migration_id: 198, name: "DeletedThreadIndex" },
        { migration_id: 199, name: "RunProviderInstanceIndex" },
        { migration_id: 200, name: "WorkflowStepThreadIndexes" },
        { migration_id: 201, name: "ProviderAutoUpdateReleases" },
        { migration_id: 202, name: "ScheduledTaskCreatedFrom" },
        { migration_id: 203, name: "ContextHandoffWindowIndex" },
        { migration_id: 204, name: "ScopedMessageSearchThreadTriggers" },
        { migration_id: 205, name: "RefreshEscapeSearchText" },
        { migration_id: 206, name: "WorkflowStepMessage" },
        { migration_id: 207, name: "DeletedThreadCleanupClaims" },
        { migration_id: 208, name: "LatestAuthoredMessageIndex" },
        { migration_id: 209, name: "FewerEventIndexWrites" },
        { migration_id: 210, name: "ResumingMessageIndex" },
        { migration_id: 211, name: "RunningNativeSubagentIndex" },
        { migration_id: 212, name: "RefreshMultilineInlineCodeSearchText" },
        { migration_id: 213, name: "SharedSessionSubagentIndexes" },
        { migration_id: 214, name: "LaunchNotices" },
        { migration_id: 215, name: "SubagentThreadIndex" },
      ]);

      const tables = yield* sql<{ readonly name: string }>`
        SELECT name
        FROM sqlite_master
        WHERE type = 'table'
          AND name IN (
            'orchestration_v2_projection_threads',
            'orchestration_v2_projection_subagents',
            'orchestration_v2_effect_outbox',
            'orchestration_v2_turn_item_positions',
            'orchestration_v2_projection_metadata',
            'orchestration_v2_projection_provider_session_bindings',
            'orchestration_v2_thread_launch_workflows',
            'orchestration_v2_legacy_imports',
            'scheduled_tasks'
          )
        ORDER BY name
      `;
      assert.deepStrictEqual(
        tables.map(({ name }) => name),
        [
          "orchestration_v2_effect_outbox",
          "orchestration_v2_legacy_imports",
          "orchestration_v2_projection_metadata",
          "orchestration_v2_projection_provider_session_bindings",
          "orchestration_v2_projection_subagents",
          "orchestration_v2_projection_threads",
          "orchestration_v2_thread_launch_workflows",
          "orchestration_v2_turn_item_positions",
          "scheduled_tasks",
        ],
      );

      const eventColumns = yield* sql<{ readonly name: string }>`
        PRAGMA table_info(orchestration_events)
      `;
      const receiptColumns = yield* sql<{ readonly name: string }>`
        PRAGMA table_info(orchestration_command_receipts)
      `;
      const threadColumns = yield* sql<{ readonly name: string }>`
        PRAGMA table_info(orchestration_v2_projection_threads)
      `;
      const subagentColumns = yield* sql<{ readonly name: string }>`
        PRAGMA table_info(orchestration_v2_projection_subagents)
      `;
      assert.ok(eventColumns.some(({ name }) => name === "application_event_version"));
      assert.ok(receiptColumns.some(({ name }) => name === "command_type"));
      assert.ok(threadColumns.some(({ name }) => name === "provider_instance_id"));
      assert.ok(subagentColumns.some(({ name }) => name === "driver"));
      assert.ok(subagentColumns.some(({ name }) => name === "provider_instance_id"));

      const indexes = yield* sql<{ readonly name: string }>`
        SELECT name
        FROM sqlite_master
        WHERE type = 'index'
          AND name IN (
            'idx_orchestration_events_application_high_water',
            'orchestration_events_v2_created_threads_idx',
            'orchestration_v2_projection_turn_items_shell_pending_idx'
          )
        ORDER BY name
      `;
      assert.deepStrictEqual(
        indexes.map(({ name }) => name),
        [
          "idx_orchestration_events_application_high_water",
          "orchestration_events_v2_created_threads_idx",
          "orchestration_v2_projection_turn_items_shell_pending_idx",
        ],
      );
    }),
  );
});
