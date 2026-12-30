import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Migrator from "effect/sql/Migrator";
import * as SqlClient from "effect/sql/SqlClient";

import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import { makeMigrationLoader, migrationManifest } from "./ForkMigrationPlan.ts";
import { runMigrations } from "./Migrations.ts";

it.layer(Layer.fresh(NodeSqliteClient.layer({ filename: ":memory:" })))(
  "fork migration owner",
  (it) => {
    it.effect(
      "carries the fork history and fresh retirement through a replacement runner host",
      () =>
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          const independentRunner = Migrator.make({});
          const executed = yield* independentRunner({ loader: makeMigrationLoader() });

          assert.deepStrictEqual(executed, migrationManifest);
          const journal = yield* sql<{ readonly id: number; readonly name: string }>`
        SELECT migration_id AS id, name FROM effect_sql_migrations ORDER BY migration_id
      `;
          assert.deepStrictEqual(
            journal.filter(({ id }) => id >= 42 && id <= 51),
            [
              { id: 42, name: "ReconcileUpstreamAndSettingsAdmin" },
              { id: 50, name: "ThreadAdapterLaunchBindings" },
              { id: 51, name: "RetireThreadAdapterAuthority" },
            ],
          );
          const retired = yield* sql`
        SELECT name FROM sqlite_master WHERE name LIKE 'thread_adapter_%'
      `;
          assert.deepStrictEqual(retired, []);
          assert.deepStrictEqual(yield* independentRunner({ loader: makeMigrationLoader() }), []);
        }),
    );
  },
);

it.layer(Layer.fresh(NodeSqliteClient.layer({ filename: ":memory:" })))(
  "migration transaction recovery",
  (it) => {
    it.effect(
      "rolls back only the failing data repair and resumes after the last finished migration",
      () =>
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          yield* runMigrations({ toMigrationInclusive: 51 });
          // Malformed historical data makes upstream's real JSON repair fail after
          // earlier continuation migrations have already attempted their DDL.
          yield* sql`
        INSERT INTO orchestration_events (
          event_id, aggregate_kind, stream_id, stream_version, event_type,
          occurred_at, actor_kind, payload_json, metadata_json
        ) VALUES (
          'synthetic-corrupt-event', 'project', 'synthetic-project', 1,
          'project.created', '2026-01-01T00:00:00.000Z', 'server',
          'invalid json', '{}'
        )
      `;
          const failure = yield* Effect.exit(runMigrations());
          assert.isTrue(Exit.isFailure(failure));

          // Each migration commits on its own, so 52 and 53 stay and the failing 54 rolls back.
          const journal = yield* sql<{ readonly id: number }>`
        SELECT MAX(migration_id) AS id FROM effect_sql_migrations
      `;
          assert.equal(journal[0]?.id, 53);
          const columns = yield* sql<{
            readonly name: string;
          }>`PRAGMA table_info(projection_threads)`;
          assert.isTrue(columns.some(({ name }) => name === "linked_pull_request_json"));
          assert.isTrue(columns.some(({ name }) => name === "unsettled_at"));
          const unchanged = yield* sql<{ readonly payload: string }>`
        SELECT payload_json AS payload FROM orchestration_events
        WHERE event_id = 'synthetic-corrupt-event'
      `;
          assert.equal(unchanged[0]?.payload, "invalid json");

          yield* sql`
        UPDATE orchestration_events SET payload_json = '{}'
        WHERE event_id = 'synthetic-corrupt-event'
      `;
          const retried = yield* runMigrations();
          assert.deepStrictEqual(
            retried,
            migrationManifest.filter(([id]) => id > 53),
          );
          assert.deepStrictEqual(yield* runMigrations(), []);
        }),
    );
  },
);

it.effect("rolls back the V2 schema and baseline events together before retry", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* runMigrations({ toMigrationInclusive: 67 });
    yield* sql`INSERT INTO projection_projects (
      project_id, title, workspace_root, scripts_json, created_at, updated_at
    ) VALUES ('synthetic-v2-rollback', 'Retained project', '/synthetic/project', '[]',
      '2026-01-01', '2026-01-01')`;
    yield* sql`CREATE TRIGGER fail_v2_continuation BEFORE INSERT ON orchestration_events
      WHEN NEW.event_id LIKE 'migration:%' BEGIN SELECT RAISE(ABORT, 'synthetic failure'); END`;
    assert.isTrue(Exit.isFailure(yield* Effect.exit(runMigrations())));
    assert.deepStrictEqual(yield* sql`SELECT MAX(migration_id) AS id FROM effect_sql_migrations`, [
      { id: 67 },
    ]);
    assert.deepStrictEqual(
      yield* sql`SELECT name FROM sqlite_master
      WHERE name = 'orchestration_v2_legacy_imports'`,
      [],
    );
    assert.deepStrictEqual(yield* sql`SELECT event_id FROM orchestration_events`, []);
    const columns = yield* sql<{ readonly name: string }>`PRAGMA table_info(orchestration_events)`;
    assert.isFalse(columns.some(({ name }) => name === "application_event_version"));
    assert.deepStrictEqual(yield* sql`SELECT title FROM projection_projects`, [
      { title: "Retained project" },
    ]);
    yield* sql`DROP TRIGGER fail_v2_continuation`;
    assert.deepStrictEqual(yield* runMigrations(), [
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
  }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: ":memory:" }))),
);

it.effect("rejects a populated journal-less database before the runner creates its journal", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`CREATE TABLE synthetic_legacy_data (text TEXT)`;
    yield* sql`INSERT INTO synthetic_legacy_data VALUES ('Keep original data')`;
    const error = yield* Effect.flip(runMigrations());
    assert.match(error.message, /populated database without a migration journal/);
    assert.deepStrictEqual(
      yield* sql`SELECT name FROM sqlite_master
      WHERE name = 'effect_sql_migrations'`,
      [],
    );
    assert.deepStrictEqual(yield* sql`SELECT * FROM synthetic_legacy_data`, [
      { text: "Keep original data" },
    ]);
  }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: ":memory:" }))),
);

it.effect("continues the current journal with stable upstream identities", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* runMigrations({ toMigrationInclusive: 70 });
    const before = yield* sql`SELECT * FROM effect_sql_migrations ORDER BY migration_id`;
    assert.deepStrictEqual(yield* runMigrations(), [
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
    assert.deepStrictEqual(
      yield* sql`SELECT * FROM effect_sql_migrations WHERE migration_id <= 70 ORDER BY migration_id`,
      before,
    );
    assert.deepStrictEqual(
      yield* sql`SELECT name FROM sqlite_master
        WHERE name IN ('scheduled_task_webhook_deliveries', 'scheduled_task_webhook_relay_deliveries', 'mcp_app_model_context')
        ORDER BY name`,
      [
        { name: "mcp_app_model_context" },
        { name: "scheduled_task_webhook_deliveries" },
        { name: "scheduled_task_webhook_relay_deliveries" },
      ],
    );
    assert.deepStrictEqual(yield* runMigrations(), []);
  }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: ":memory:" }))),
);

it.effect.each([71, 78, 999])("rejects unsupported journal identity %s before writes", (id) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* runMigrations({ toMigrationInclusive: 70 });
    yield* sql`INSERT INTO effect_sql_migrations (migration_id, name)
      VALUES (${id}, 'SyntheticUnsupportedMigration')`;
    const journal = yield* sql`SELECT * FROM effect_sql_migrations ORDER BY migration_id`;
    const schema = yield* sql`SELECT * FROM sqlite_master ORDER BY type, name`;
    const error = yield* Effect.flip(runMigrations());
    assert.equal(
      error.message,
      `Unsupported fork migration identity at ${id}: SyntheticUnsupportedMigration`,
    );
    assert.deepStrictEqual(
      yield* sql`SELECT * FROM effect_sql_migrations ORDER BY migration_id`,
      journal,
    );
    assert.deepStrictEqual(yield* sql`SELECT * FROM sqlite_master ORDER BY type, name`, schema);
  }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: ":memory:" }))),
);

it.effect("rolls back only the failing continuation migration and resumes after it", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* runMigrations({ toMigrationInclusive: 70 });
    // Fail 80's index creation after 79 has committed in its own transaction.
    yield* sql`CREATE TABLE scheduled_task_webhook_relay_deliveries (relay_delivery_id TEXT)`;
    const journal = yield* sql`SELECT * FROM effect_sql_migrations ORDER BY migration_id`;
    assert.isTrue(Exit.isFailure(yield* Effect.exit(runMigrations())));
    const continued = yield* sql<{ readonly migration_id: number }>`
      SELECT migration_id FROM effect_sql_migrations ORDER BY migration_id`;
    assert.deepStrictEqual(
      continued.map((row) => row.migration_id),
      [...journal.map((row) => row.migration_id), 79],
    );
    assert.deepStrictEqual(
      yield* sql`SELECT name FROM sqlite_master
        WHERE name IN ('scheduled_task_webhook_deliveries', 'idx_scheduled_task_webhook_relay_deliveries_seen')
        ORDER BY name`,
      [{ name: "scheduled_task_webhook_deliveries" }],
    );
    yield* sql`DROP TABLE scheduled_task_webhook_relay_deliveries`;
    assert.deepStrictEqual(
      yield* runMigrations(),
      migrationManifest.filter(([id]) => id > 79),
    );
    assert.deepStrictEqual(yield* runMigrations(), []);
  }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: ":memory:" }))),
);
