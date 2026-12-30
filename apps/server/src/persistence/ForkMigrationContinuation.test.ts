import { ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import { runMigrations } from "./Migrations.ts";

const sqliteLayer = NodeSqliteClient.layer({ filename: ":memory:" });
const layer = it.layer(Layer.fresh(sqliteLayer));

const MODEL_SELECTION = '{"instanceId":"codex","model":"gpt-5.6-sol"}';
const encodeJson = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown));
const decodeJson = Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Unknown));
const LINKED_PULL_REQUEST = {
  projectId: ProjectId.make("project-reset"),
  repository: "example/t3code-fixture",
  number: 57,
  url: "https://example.test/pulls/57",
};

layer("fork migration continuation", (it) => {
  it.effect("applies repairs and preserves the continued legacy import fields", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      // These legacy tables are the recovery and V2 import substrate. Read the
      // stored fields directly rather than revive the retired V1 repository hosts.
      const projects = {
        getById: ({ projectId }: { readonly projectId: ProjectId }) =>
          sql`SELECT default_model_selection_json AS model, auto_pull AS autoPull,
              project_icon_json AS icon FROM projection_projects WHERE project_id = ${projectId}`.pipe(
            Effect.map((rows) =>
              Option.fromNullishOr(
                rows[0] === undefined
                  ? undefined
                  : {
                      defaultModelSelection:
                        rows[0].model === null ? null : decodeJson(String(rows[0].model)),
                      autoPull: rows[0].autoPull === 1,
                      projectIcon: rows[0].icon === null ? null : decodeJson(String(rows[0].icon)),
                    },
              ),
            ),
          ),
      };
      const threads = {
        getById: ({ threadId }: { readonly threadId: ThreadId }) =>
          sql`SELECT linked_pull_request_json AS linked, branch_pull_request_json AS branch,
              title_state_json AS title, active_order_key AS activeOrderKey,
              auto_settle_disabled_at AS autoSettleDisabledAt, unsettled_at AS unsettledAt,
              settled_at AS settledAt FROM projection_threads WHERE thread_id = ${threadId}`.pipe(
            Effect.map((rows) =>
              Option.fromNullishOr(
                rows[0] === undefined
                  ? undefined
                  : {
                      linkedPullRequest:
                        rows[0].linked === null ? null : decodeJson(String(rows[0].linked)),
                      branchPullRequest:
                        rows[0].branch === null ? null : decodeJson(String(rows[0].branch)),
                      titleState: rows[0].title === null ? null : decodeJson(String(rows[0].title)),
                      activeOrderKey: rows[0].activeOrderKey,
                      autoSettleDisabledAt: rows[0].autoSettleDisabledAt,
                      unsettledAt: rows[0].unsettledAt,
                      settledAt: rows[0].settledAt,
                    },
              ),
            ),
          ),
      };

      yield* runMigrations({ toMigrationInclusive: 53 });

      yield* sql`
        INSERT INTO projection_projects (
          project_id,
          title,
          workspace_root,
          default_model_selection_json,
          default_thread_env_mode,
          favicon_path,
          scripts_json,
          created_at,
          updated_at,
          deleted_at
        )
        VALUES
          (
            'project-automatic',
            'Automatic fixture',
            '/tmp/synthetic-project-automatic',
            ${MODEL_SELECTION},
            NULL,
            NULL,
            '[]',
            '2026-06-01T00:00:00.000Z',
            '2026-06-01T00:00:00.000Z',
            NULL
          ),
          (
            'project-reset',
            'Reset fixture',
            '/tmp/synthetic-project-reset',
            NULL,
            'local',
            NULL,
            '[]',
            '2026-06-02T00:00:00.000Z',
            '2026-06-03T00:00:00.000Z',
            NULL
          )
      `;

      // The explicit null metadata value records a user reset and excludes the
      // earlier creation selection from the automatic-default repair.
      yield* sql`
        INSERT INTO orchestration_events (
          event_id,
          aggregate_kind,
          stream_id,
          stream_version,
          event_type,
          occurred_at,
          command_id,
          causation_event_id,
          correlation_id,
          actor_kind,
          payload_json,
          metadata_json
        )
        VALUES
          (
            'event-automatic-created',
            'project',
            'project-automatic',
            0,
            'project.created',
            '2026-06-01T00:00:00.000Z',
            'command-automatic-created',
            NULL,
            'command-automatic-created',
            'client',
            ${encodeJson({
              projectId: "project-automatic",
              defaultModelSelection: {
                instanceId: "codex",
                model: "gpt-5.6-sol",
              },
              preservedMarker: "automatic-fixture",
            })},
            '{}'
          ),
          (
            'event-reset-created',
            'project',
            'project-reset',
            0,
            'project.created',
            '2026-06-02T00:00:00.000Z',
            'command-reset-created',
            NULL,
            'command-reset-created',
            'client',
            ${encodeJson({
              projectId: "project-reset",
              defaultModelSelection: {
                instanceId: "codex",
                model: "gpt-5.6-sol",
              },
            })},
            '{}'
          ),
          (
            'event-reset-updated',
            'project',
            'project-reset',
            1,
            'project.meta-updated',
            '2026-06-03T00:00:00.000Z',
            'command-reset-updated',
            NULL,
            'command-reset-updated',
            'client',
            ${encodeJson({
              projectId: "project-reset",
              defaultModelSelection: null,
            })},
            '{}'
          )
      `;

      yield* sql`
        INSERT INTO projection_threads (
          thread_id,
          project_id,
          title,
          model_selection_json,
          runtime_mode,
          interaction_mode,
          linked_pull_request_json,
          latest_turn_id,
          created_at,
          updated_at,
          settled_override,
          settled_at,
          unsettled_at,
          latest_user_message_at,
          deleted_at
        )
        VALUES
          (
            'thread-automatic',
            'project-reset',
            'Automatic settlement fixture',
            ${MODEL_SELECTION},
            'full-access',
            'default',
            ${encodeJson(LINKED_PULL_REQUEST)},
            NULL,
            '2026-06-02T00:00:00.000Z',
            '2026-10-01T00:00:00.000Z',
            'settled',
            '2026-09-01T00:00:00.000Z',
            '2026-07-01T00:00:00.000Z',
            '2026-10-01T00:00:00.000Z',
            NULL
          ),
          (
            'thread-manual',
            'project-reset',
            'Manual settlement fixture',
            ${MODEL_SELECTION},
            'full-access',
            'default',
            NULL,
            NULL,
            '2026-06-02T00:00:00.000Z',
            '2026-08-15T00:00:00.000Z',
            'settled',
            '2026-08-15T00:00:00.000Z',
            NULL,
            '2026-07-15T00:00:00.000Z',
            NULL
          ),
          (
            'thread-mismatched-stamp',
            'project-reset',
            'Mismatched automatic stamp fixture',
            ${MODEL_SELECTION},
            'full-access',
            'default',
            NULL,
            NULL,
            '2026-06-02T00:00:00.000Z',
            '2026-09-02T00:00:00.000Z',
            'settled',
            '2026-09-02T00:00:00.000Z',
            NULL,
            '2026-07-20T00:00:00.000Z',
            NULL
          )
      `;

      // Assistant messages and user activity after the sweep are not eligible
      // timestamps, leaving the earlier user message as the repair boundary.
      yield* sql`
        INSERT INTO projection_thread_messages (
          message_id,
          thread_id,
          turn_id,
          role,
          text,
          is_streaming,
          created_at,
          updated_at
        )
        VALUES
          (
            'message-eligible-user',
            'thread-automatic',
            NULL,
            'user',
            'Eligible prompt',
            0,
            '2026-07-01T00:00:00.000Z',
            '2026-07-01T00:00:00.000Z'
          ),
          (
            'message-assistant',
            'thread-automatic',
            NULL,
            'assistant',
            'Excluded response',
            0,
            '2026-08-01T00:00:00.000Z',
            '2026-08-01T00:00:00.000Z'
          ),
          (
            'message-late-user',
            'thread-automatic',
            NULL,
            'user',
            'Excluded later prompt',
            0,
            '2026-10-01T00:00:00.000Z',
            '2026-10-01T00:00:00.000Z'
          )
      `;

      yield* sql`
        INSERT INTO orchestration_events (
          event_id,
          aggregate_kind,
          stream_id,
          stream_version,
          event_type,
          occurred_at,
          command_id,
          causation_event_id,
          correlation_id,
          actor_kind,
          payload_json,
          metadata_json
        )
        VALUES
          (
            'event-thread-automatic',
            'thread',
            'thread-automatic',
            0,
            'thread.settled',
            '2026-09-01T00:00:00.000Z',
            'server:auto-settle:thread-automatic:synthetic',
            NULL,
            'server:auto-settle:thread-automatic:synthetic',
            'server',
            ${encodeJson({
              threadId: "thread-automatic",
              settledAt: "2026-09-01T00:00:00.000Z",
              updatedAt: "2026-09-01T00:00:00.000Z",
            })},
            '{}'
          ),
          (
            'event-thread-manual',
            'thread',
            'thread-manual',
            0,
            'thread.settled',
            '2026-08-15T00:00:00.000Z',
            'command-manual-settlement',
            NULL,
            'command-manual-settlement',
            'client',
            ${encodeJson({
              threadId: "thread-manual",
              settledAt: "2026-08-15T00:00:00.000Z",
              updatedAt: "2026-08-15T00:00:00.000Z",
            })},
            '{}'
          ),
          (
            'event-thread-mismatched-stamp',
            'thread',
            'thread-mismatched-stamp',
            0,
            'thread.settled',
            '2026-09-01T00:00:00.000Z',
            'server:auto-settle:thread-mismatched-stamp:synthetic',
            NULL,
            'server:auto-settle:thread-mismatched-stamp:synthetic',
            'server',
            ${encodeJson({
              threadId: "thread-mismatched-stamp",
              settledAt: "2026-09-02T00:00:00.000Z",
              updatedAt: "2026-09-02T00:00:00.000Z",
            })},
            '{}'
          )
      `;

      const preservedEventsBefore = yield* sql<{
        readonly eventId: string;
        readonly payloadJson: string;
      }>`
        SELECT event_id AS "eventId", payload_json AS "payloadJson"
        FROM orchestration_events
        WHERE event_id <> 'event-automatic-created' AND event_id NOT LIKE 'migration:%'
        ORDER BY event_id
      `;

      const executed = yield* runMigrations();
      assert.deepStrictEqual(
        executed.map(([id, name]) => [id, name]),
        [
          [54, "ClearAutomaticProjectModelDefaults"],
          [55, "ProjectionProjectsAutoPull"],
          [56, "RepairAutomaticSettlementTimestamps"],
          [57, "ProjectionProjectIcon"],
          [58, "PairingEnrollmentClass"],
          [59, "InteractionCommandFingerprints"],
          [60, "ProjectionThreadBranchPullRequest"],
          [61, "ProjectionThreadsActiveOrderKey"],
          [62, "ProjectionThreadPullRequests"],
          [63, "ProjectionThreadMessageContext"],
          [64, "ProjectionThreadTitleState"],
          [65, "PullRequestFilesViewed"],
          [66, "ProjectionThreadsAutoSettleDisabledAt"],
          [67, "ProjectionThreadCreationSurface"],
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
        ],
      );

      yield* sql`
        UPDATE projection_projects
        SET
          auto_pull = 1,
          project_icon_json = ${encodeJson({ kind: "emoji", emoji: "🧪" })}
        WHERE project_id = 'project-reset'
      `;
      const titleState = {
        source: "manual",
        version: "synthetic-title-version",
        needsRefinement: false,
      };
      yield* sql`
        UPDATE projection_threads
        SET title_state_json = ${encodeJson(titleState)},
            branch_pull_request_json = ${encodeJson(LINKED_PULL_REQUEST)},
            active_order_key = 'synthetic-active-order',
            auto_settle_disabled_at = '2026-07-01T00:00:00.000Z'
        WHERE thread_id = 'thread-automatic'
      `;
      const linkedRows = yield* sql<{
        readonly repository: string;
        readonly number: number;
        readonly source: string;
      }>`
        SELECT repository, number, source
        FROM projection_thread_pull_requests
        WHERE thread_id = 'thread-automatic'
      `;
      assert.deepStrictEqual(linkedRows, [
        { repository: LINKED_PULL_REQUEST.repository, number: 57, source: "manual" },
      ]);
      const messageColumns = yield* sql<{ readonly name: string }>`
        PRAGMA table_info(projection_thread_messages)
      `;
      assert.isTrue(messageColumns.some(({ name }) => name === "context_json"));
      const scheduledTaskColumns = yield* sql<{ readonly name: string }>`
        PRAGMA table_info(scheduled_tasks)
      `;
      assert.isTrue(scheduledTaskColumns.some(({ name }) => name === "gate_script"));
      yield* sql`
        INSERT INTO pull_request_files_viewed (
          provider, host, repository, number, viewer, path, revision, viewed_at
        ) VALUES (
          'github', 'example.test', 'example/t3code-fixture', 57,
          'synthetic-viewer', 'src/example.ts', 'synthetic-revision',
          '2026-07-01T00:00:00.000Z'
        )
      `;
      const viewedFiles = yield* sql<{ readonly path: string; readonly revision: string }>`
        SELECT path, revision FROM pull_request_files_viewed
      `;
      assert.deepStrictEqual(viewedFiles, [
        { path: "src/example.ts", revision: "synthetic-revision" },
      ]);

      const automaticProject = Option.getOrNull(
        yield* projects.getById({ projectId: ProjectId.make("project-automatic") }),
      );
      assert.strictEqual(automaticProject?.defaultModelSelection, null);
      assert.strictEqual(automaticProject?.autoPull, false);
      assert.strictEqual(automaticProject?.projectIcon, null);

      const resetProject = Option.getOrNull(
        yield* projects.getById({ projectId: ProjectId.make("project-reset") }),
      );
      assert.strictEqual(resetProject?.defaultModelSelection, null);
      assert.strictEqual(resetProject?.autoPull, true);
      assert.deepStrictEqual(resetProject?.projectIcon, { kind: "emoji", emoji: "🧪" });

      const automaticThread = Option.getOrNull(
        yield* threads.getById({ threadId: ThreadId.make("thread-automatic") }),
      );
      assert.deepStrictEqual(automaticThread?.linkedPullRequest, LINKED_PULL_REQUEST);
      assert.deepStrictEqual(automaticThread?.branchPullRequest, LINKED_PULL_REQUEST);
      assert.deepStrictEqual(automaticThread?.titleState, titleState);
      assert.strictEqual(automaticThread?.activeOrderKey, "synthetic-active-order");
      assert.strictEqual(automaticThread?.autoSettleDisabledAt, "2026-07-01T00:00:00.000Z");
      assert.strictEqual(automaticThread?.unsettledAt, "2026-07-01T00:00:00.000Z");
      assert.strictEqual(automaticThread?.settledAt, "2026-07-01T00:00:00.000Z");

      const manualThread = Option.getOrNull(
        yield* threads.getById({ threadId: ThreadId.make("thread-manual") }),
      );
      assert.strictEqual(manualThread?.settledAt, "2026-08-15T00:00:00.000Z");

      const mismatchedThread = Option.getOrNull(
        yield* threads.getById({ threadId: ThreadId.make("thread-mismatched-stamp") }),
      );
      assert.strictEqual(mismatchedThread?.settledAt, "2026-09-02T00:00:00.000Z");

      const automaticCreation = yield* sql<{ readonly payloadJson: string }>`
        SELECT payload_json AS "payloadJson"
        FROM orchestration_events
        WHERE event_id = 'event-automatic-created'
      `;
      assert.deepStrictEqual(decodeJson(automaticCreation[0]!.payloadJson), {
        projectId: "project-automatic",
        defaultModelSelection: null,
        preservedMarker: "automatic-fixture",
      });

      const preservedEventsAfter = yield* sql<{
        readonly eventId: string;
        readonly payloadJson: string;
      }>`
        SELECT event_id AS "eventId", payload_json AS "payloadJson"
        FROM orchestration_events
        WHERE event_id <> 'event-automatic-created' AND event_id NOT LIKE 'migration:%'
        ORDER BY event_id
      `;
      assert.deepStrictEqual(preservedEventsAfter, preservedEventsBefore);
    }),
  );
});
