import * as Effect from "effect/Effect";
import * as CliError from "effect/cli/CliError";
import * as Migrator from "effect/sql/Migrator";
import * as SqlClient from "effect/sql/SqlClient";

import Migration0001 from "./Migrations/001_OrchestrationEvents.ts";
import Migration0002 from "./Migrations/002_OrchestrationCommandReceipts.ts";
import Migration0003 from "./Migrations/003_CheckpointDiffBlobs.ts";
import Migration0004 from "./Migrations/004_ProviderSessionRuntime.ts";
import Migration0005 from "./Migrations/005_Projections.ts";
import Migration0006 from "./Migrations/006_ProjectionThreadSessionRuntimeModeColumns.ts";
import Migration0007 from "./Migrations/007_ProjectionThreadMessageAttachments.ts";
import Migration0008 from "./Migrations/008_ProjectionThreadActivitySequence.ts";
import Migration0009 from "./Migrations/009_ProviderSessionRuntimeMode.ts";
import Migration0010 from "./Migrations/010_ProjectionThreadsRuntimeMode.ts";
import Migration0011 from "./Migrations/011_OrchestrationThreadCreatedRuntimeMode.ts";
import Migration0012 from "./Migrations/012_ProjectionThreadsInteractionMode.ts";
import Migration0013 from "./Migrations/013_ProjectionThreadProposedPlans.ts";
import Migration0014 from "./Migrations/014_ProjectionThreadProposedPlanImplementation.ts";
import Migration0015 from "./Migrations/015_ProjectionTurnsSourceProposedPlan.ts";
import Migration0016 from "./Migrations/016_CanonicalizeModelSelections.ts";
import Migration0017 from "./Migrations/017_ProjectionThreadsArchivedAt.ts";
import Migration0018 from "./Migrations/018_ProjectionThreadsArchivedAtIndex.ts";
import Migration0019 from "./Migrations/019_ProjectionSnapshotLookupIndexes.ts";
import Migration0020 from "./Migrations/020_AuthAccessManagement.ts";
import Migration0021 from "./Migrations/021_AuthSessionClientMetadata.ts";
import Migration0022 from "./Migrations/022_AuthSessionLastConnectedAt.ts";
import Migration0023 from "./Migrations/023_ProjectionThreadShellSummary.ts";
import Migration0024 from "./Migrations/024_BackfillProjectionThreadShellSummary.ts";
import Migration0025 from "./Migrations/025_CleanupInvalidProjectionPendingApprovals.ts";
import Migration0026 from "./Migrations/026_CanonicalizeModelSelectionOptions.ts";
import Migration0027 from "./Migrations/027_ProviderSessionRuntimeInstanceId.ts";
import Migration0028 from "./Migrations/028_ProjectionThreadSessionInstanceId.ts";
import Migration0029 from "./Migrations/029_ProjectionThreadDetailOrderingIndexes.ts";
import Migration0030 from "./Migrations/030_ProjectionThreadShellArchiveIndexes.ts";
import Migration0031 from "./Migrations/031_AuthAuthorizationScopes.ts";
import Migration0032 from "./Migrations/032_AuthPairingProofKeyThumbprint.ts";
import Migration0033 from "./Migrations/033_ProjectionThreadsSettled.ts";
import Migration0034 from "./Migrations/034_ProjectionThreadsSnoozed.ts";
import Migration0035 from "./Migrations/035_ProjectionThreadTitleRegeneration.ts";
import Migration0036 from "./Migrations/036_ProjectionThreadsPinned.ts";
import Migration0037 from "./Migrations/037_ProjectionTurnsKeysetIndex.ts";
import Migration0038 from "./Migrations/038_ProjectionThreadsPinOrderKey.ts";
import Migration0039 from "./Migrations/039_ProjectionProjectsDefaultThreadEnvMode.ts";
import Migration0040 from "./Migrations/040_ProjectionProjectFaviconPath.ts";
import Migration0041 from "./Migrations/041_AuthSessionClientConnection.ts";
import Migration0042 from "./Migrations/042_ReconcileUpstreamAndSettingsAdmin.ts";
import Migration0050 from "./Migrations/050_ThreadAdapterLaunchBindings.ts";
import Migration0051 from "./Migrations/051_RetireThreadAdapterAuthority.ts";
import Migration0058 from "./Migrations/058_PairingEnrollmentClass.ts";
import Migration0059 from "./Migrations/059_InteractionCommandFingerprints.ts";
import UpstreamMigration0042 from "./Migrations/042_ProjectionThreadLinkedPullRequest.ts";
import UpstreamMigration0043 from "./Migrations/043_ProjectionThreadsUnsettledAt.ts";
import UpstreamMigration0044 from "./Migrations/044_ClearAutomaticProjectModelDefaults.ts";
import UpstreamMigration0045 from "./Migrations/045_ProjectionProjectsAutoPull.ts";
import UpstreamMigration0046 from "./Migrations/046_RepairAutomaticSettlementTimestamps.ts";
import UpstreamMigration0047 from "./Migrations/047_ProjectionProjectIcon.ts";
import UpstreamMigration0048 from "./Migrations/048_ProjectionThreadBranchPullRequest.ts";
import UpstreamMigration0049 from "./Migrations/049_ProjectionThreadsActiveOrderKey.ts";
import UpstreamMigration0050 from "./Migrations/050_ProjectionThreadPullRequests.ts";
import UpstreamMigration0051 from "./Migrations/051_ProjectionThreadMessageContext.ts";
import UpstreamMigration0052 from "./Migrations/052_ProjectionThreadTitleState.ts";
import UpstreamMigration0053 from "./Migrations/053_PullRequestFilesViewed.ts";
import UpstreamMigration0054 from "./Migrations/054_ProjectionThreadsAutoSettleDisabledAt.ts";
import Migration0067 from "./Migrations/067_ProjectionThreadCreationSurface.ts";
import UpstreamMigration0055 from "./Migrations/055_OrchestrationV2.ts";
import UpstreamMigration0056 from "./Migrations/056_RemoveRedundantProjectionIndexes.ts";

import UpstreamMigration0057 from "./Migrations/057_ScheduledTaskWebhooks.ts";
import UpstreamMigration0058 from "./Migrations/058_WebhookRelayDeliveries.ts";
import UpstreamMigration0059 from "./Migrations/059_McpAppModelContext.ts";
import UpstreamMigration0060 from "./Migrations/060_ThreadSnapshotWindowIndexes.ts";
import UpstreamMigration0061 from "./Migrations/061_PullRequestReviewGuides.ts";
import UpstreamMigration0062 from "./Migrations/062_ThreadFailureLookupIndex.ts";
import UpstreamMigration0063 from "./Migrations/063_DropUnusedV1Projections.ts";
import UpstreamMigration0064 from "./Migrations/064_CanonicalizeThreadPullRequestLinks.ts";
import UpstreamMigration0065 from "./Migrations/065_CodexUsageNativeTurnIndex.ts";
import UpstreamMigration0066 from "./Migrations/066_RepairClientSettlementTimestamps.ts";
import UpstreamMigration0067 from "./Migrations/067_WebhookDedupe.ts";
import UpstreamMigration0068 from "./Migrations/068_ShellStopRequestIndex.ts";
import UpstreamMigration0069 from "./Migrations/069_ThreadMessageSearch.ts";
import UpstreamMigration0070 from "./Migrations/070_PeerLinks.ts";
import UpstreamMigration0071 from "./Migrations/071_PeerLinkFence.ts";
import UpstreamMigration0072 from "./Migrations/072_WaitingLinkRequestIndex.ts";
import UpstreamMigration0073 from "./Migrations/073_ActiveTurnItemIndexes.ts";
import UpstreamMigration0074 from "./Migrations/074_ExcludeAttachmentPlaceholdersFromSearch.ts";
import UpstreamMigration0075 from "./Migrations/075_SubagentDeliveryState.ts";
import UpstreamMigration0076 from "./Migrations/076_ProjectionProjectsPinArchive.ts";
import UpstreamMigration0077 from "./Migrations/077_RepairBooleanSettledOverride.ts";
import UpstreamMigration0078 from "./Migrations/078_DropOrchestrationEventCorrelationIndex.ts";
import UpstreamMigration0079 from "./Migrations/079_DelegatedRecoveryIndexes.ts";
import UpstreamMigration0080 from "./Migrations/080_ScheduledTaskThreadMode.ts";
import UpstreamMigration0081 from "./Migrations/081_ProjectionMessageSearchText.ts";
import UpstreamMigration0082 from "./Migrations/082_TurnItemConversationIndex.ts";
import UpstreamMigration0083 from "./Migrations/083_CommandReadIndexes.ts";
import UpstreamMigration0084 from "./Migrations/084_LastExecutedRunIndex.ts";
import UpstreamMigration0085 from "./Migrations/085_TurnItemCounts.ts";
import UpstreamMigration0086 from "./Migrations/086_QueuedTurnInputIndex.ts";
import UpstreamMigration0087 from "./Migrations/087_ProjectionProjectsCustomTitle.ts";
import UpstreamMigration0088 from "./Migrations/088_TurnItemTypeStatusIndex.ts";
import UpstreamMigration0089 from "./Migrations/089_ShellThreadReadIndexes.ts";
import UpstreamMigration0090 from "./Migrations/090_AuthConnectDevices.ts";
import UpstreamMigration0091 from "./Migrations/091_AuthConnectDeniedRequests.ts";
import UpstreamMigration0092 from "./Migrations/092_QueuedTurnInputIndexJsonValid.ts";
import UpstreamMigration0093 from "./Migrations/093_ProviderTurnAttemptIndex.ts";
import UpstreamMigration0094 from "./Migrations/094_TurnItemMessageOrdinalIndex.ts";
import UpstreamMigration0095 from "./Migrations/095_TurnItemInlineWorkOutput.ts";
import UpstreamMigration0096 from "./Migrations/096_RepairStaleTitleRegeneration.ts";
import UpstreamMigration0097 from "./Migrations/097_IssueTrackerBindings.ts";
import UpstreamMigration0098 from "./Migrations/098_ActiveShellIndexIndexes.ts";
import UpstreamMigration0099 from "./Migrations/099_BackgroundRecoveryIndexes.ts";
import UpstreamMigration0100 from "./Migrations/100_TurnStartReadIndexes.ts";
import UpstreamMigration0101 from "./Migrations/101_DelegatedTaskReadIndexes.ts";
import UpstreamMigration0102 from "./Migrations/102_ThreadItemCounts.ts";
import UpstreamMigration0103 from "./Migrations/103_IssueTrackerAdditionalScopes.ts";
import UpstreamMigration0104 from "./Migrations/104_ProjectionProjectsTrackedFolders.ts";
import UpstreamMigration0105 from "./Migrations/105_TaskFolders.ts";
import UpstreamMigration0106 from "./Migrations/106_WorktreePathKeyIndex.ts";
import UpstreamMigration0107 from "./Migrations/107_DeferredSlashCommandIndex.ts";
import UpstreamMigration0108 from "./Migrations/108_AgentFeedback.ts";
import UpstreamMigration0109 from "./Migrations/109_IssueTrackerAccounts.ts";
import UpstreamMigration0110 from "./Migrations/110_Workflows.ts";
import UpstreamMigration0111 from "./Migrations/111_SupersededRunAttemptIndex.ts";
import UpstreamMigration0112 from "./Migrations/112_LayoutCommandApprovals.ts";
import UpstreamMigration0113 from "./Migrations/113_WorkflowSkippedRuns.ts";
import UpstreamMigration0114 from "./Migrations/114_WorkflowRunIndexes.ts";
import UpstreamMigration0115 from "./Migrations/115_WorkflowRunTags.ts";
import UpstreamMigration0116 from "./Migrations/116_ForkHistoryMembership.ts";
import UpstreamMigration0117 from "./Migrations/117_WorkflowMailSender.ts";
import UpstreamMigration0118 from "./Migrations/118_WorkflowPools.ts";
import UpstreamMigration0119 from "./Migrations/119_WorkflowRunSubject.ts";
import UpstreamMigration0120 from "./Migrations/120_PeerLinkReachabilityErrors.ts";
import UpstreamMigration0121 from "./Migrations/121_AgentFeedbackErrorCode.ts";
import UpstreamMigration0122 from "./Migrations/122_WorkflowOpenedRunReceipts.ts";
import UpstreamMigration0123 from "./Migrations/123_WorkflowRunTagIndex.ts";
import UpstreamMigration0124 from "./Migrations/124_PullRequestThreadIndex.ts";
import UpstreamMigration0125 from "./Migrations/125_WorkflowRunReferenceLookup.ts";
import UpstreamMigration0126 from "./Migrations/126_ScheduledTaskPendingOutcome.ts";
import UpstreamMigration0127 from "./Migrations/127_ScheduledRunPromptIndex.ts";
import UpstreamMigration0128 from "./Migrations/128_RunRestartContinuationIndex.ts";
import UpstreamMigration0129 from "./Migrations/129_PendingSettleScripts.ts";
import UpstreamMigration0130 from "./Migrations/130_CleanMessageSearchIndex.ts";
import UpstreamMigration0131 from "./Migrations/131_WorkflowRunResultPreviews.ts";
import UpstreamMigration0132 from "./Migrations/132_DropCommandReceiptSequenceIndex.ts";
import UpstreamMigration0133 from "./Migrations/133_StripStoredToolOutputImageBytes.ts";
import UpstreamMigration0134 from "./Migrations/134_RefreshLinkLabelSearchText.ts";
import UpstreamMigration0135 from "./Migrations/135_ScheduledTaskGateScript.ts";
import UpstreamMigration0136 from "./Migrations/136_DropUnusedNodeAndTurnItemIndexes.ts";
import UpstreamMigration0137 from "./Migrations/137_EffectClaimIndex.ts";
import UpstreamMigration0138 from "./Migrations/138_ActiveShellIndexDelegatedFrom.ts";
import UpstreamMigration0139 from "./Migrations/139_TurnItemFoldPlanningIndexes.ts";
import UpstreamMigration0140 from "./Migrations/140_LimitRecoveryWakeIndex.ts";
import UpstreamMigration0141 from "./Migrations/141_PendingHandoffIndex.ts";
import UpstreamMigration0142 from "./Migrations/142_ThreadWorktreeLookupIndex.ts";
import UpstreamMigration0143 from "./Migrations/143_IssueThreadIndex.ts";
import UpstreamMigration0144 from "./Migrations/144_ScheduledTaskSendMode.ts";
import UpstreamMigration0146 from "./Migrations/146_EffectOutboxPruneIndex.ts";
import UpstreamMigration0147 from "./Migrations/147_WorkflowStepThreadIndex.ts";
import UpstreamMigration0148 from "./Migrations/148_HomeWidgets.ts";
import UpstreamMigration0149 from "./Migrations/149_HomeWidgetInlineWorkOutput.ts";
import UpstreamMigration0150 from "./Migrations/150_ActiveThreadGroupIndex.ts";
import UpstreamMigration0151 from "./Migrations/151_WebhookTaskDueIndex.ts";
import UpstreamMigration0152 from "./Migrations/152_GuestShareLookupIndex.ts";
import UpstreamMigration0153 from "./Migrations/153_RunUpdatedEventIndex.ts";
import UpstreamMigration0154 from "./Migrations/154_WorkflowRunsByWorkflowIndex.ts";
import UpstreamMigration0155 from "./Migrations/155_WorkflowExpiryIndexes.ts";
import UpstreamMigration0156 from "./Migrations/156_WorkflowRunningStepIndex.ts";
import UpstreamMigration0157 from "./Migrations/157_FreshContextRunIndex.ts";
import UpstreamMigration0158 from "./Migrations/158_WorkflowRunsParentWaitIndex.ts";
import UpstreamMigration0159 from "./Migrations/159_LiveRunForkIndex.ts";
import UpstreamMigration0160 from "./Migrations/160_ProjectSettledThreadsIndex.ts";
import UpstreamMigration0161 from "./Migrations/161_TimelineHistoryReadIndexes.ts";
import UpstreamMigration0162 from "./Migrations/162_LegacyCommandReceiptsIndex.ts";
import UpstreamMigration0163 from "./Migrations/163_ThreadMessageCjkSearch.ts";
import UpstreamMigration0164 from "./Migrations/164_ProviderThreadNativeIdIndex.ts";
import UpstreamMigration0165 from "./Migrations/165_ProviderTurnUsageIndex.ts";
import UpstreamMigration0166 from "./Migrations/166_PendingMergeBackTransferIndex.ts";
import UpstreamMigration0167 from "./Migrations/167_RemoteDelegatedTaskIndex.ts";
import UpstreamMigration0168 from "./Migrations/168_TurnPlanningIndexes.ts";
import UpstreamMigration0169 from "./Migrations/169_LiveWindowReadIndexes.ts";
import UpstreamMigration0170 from "./Migrations/170_TaskFolderBaseBranch.ts";
import UpstreamMigration0171 from "./Migrations/171_DeletedThreadWorktreeIndex.ts";
import UpstreamMigration0172 from "./Migrations/172_PullRequestWatchCandidateIndex.ts";
import UpstreamMigration0173 from "./Migrations/173_RemoteResultIndex.ts";
import UpstreamMigration0174 from "./Migrations/174_DeletedThreadIndex.ts";
import UpstreamMigration0175 from "./Migrations/175_RunProviderInstanceIndex.ts";
import UpstreamMigration0176 from "./Migrations/176_WorkflowStepThreadIndexes.ts";
import UpstreamMigration0177 from "./Migrations/177_ProviderAutoUpdateReleases.ts";
import UpstreamMigration0178 from "./Migrations/178_ScheduledTaskCreatedFrom.ts";
import UpstreamMigration0179 from "./Migrations/179_ContextHandoffWindowIndex.ts";
import UpstreamMigration0180 from "./Migrations/180_ScopedMessageSearchThreadTriggers.ts";
import UpstreamMigration0181 from "./Migrations/181_RefreshEscapeSearchText.ts";
import UpstreamMigration0182 from "./Migrations/182_WorkflowStepMessage.ts";
import UpstreamMigration0183 from "./Migrations/183_DeletedThreadCleanupClaims.ts";
import UpstreamMigration0184 from "./Migrations/184_LatestAuthoredMessageIndex.ts";
import UpstreamMigration0185 from "./Migrations/185_FewerEventIndexWrites.ts";
import UpstreamMigration0186 from "./Migrations/186_ResumingMessageIndex.ts";
import UpstreamMigration0187 from "./Migrations/187_RunningNativeSubagentIndex.ts";
import UpstreamMigration0188 from "./Migrations/188_RefreshMultilineInlineCodeSearchText.ts";
import UpstreamMigration0189 from "./Migrations/189_SharedSessionSubagentIndexes.ts";
import UpstreamMigration0190 from "./Migrations/190_LaunchNotices.ts";
import UpstreamMigration0191 from "./Migrations/191_SubagentThreadIndex.ts";
import UpstreamMigration0145 from "./Migrations/145_SubagentResultTransferIndex.ts";

import Migration0083 from "./Migrations/083_RetireBoardAndCollective.ts";
import Migration0085 from "./Migrations/085_PublishedResponseActivityIndex.ts";

export const migrationEntries = [
  [1, "OrchestrationEvents", Migration0001],
  [2, "OrchestrationCommandReceipts", Migration0002],
  [3, "CheckpointDiffBlobs", Migration0003],
  [4, "ProviderSessionRuntime", Migration0004],
  [5, "Projections", Migration0005],
  [6, "ProjectionThreadSessionRuntimeModeColumns", Migration0006],
  [7, "ProjectionThreadMessageAttachments", Migration0007],
  [8, "ProjectionThreadActivitySequence", Migration0008],
  [9, "ProviderSessionRuntimeMode", Migration0009],
  [10, "ProjectionThreadsRuntimeMode", Migration0010],
  [11, "OrchestrationThreadCreatedRuntimeMode", Migration0011],
  [12, "ProjectionThreadsInteractionMode", Migration0012],
  [13, "ProjectionThreadProposedPlans", Migration0013],
  [14, "ProjectionThreadProposedPlanImplementation", Migration0014],
  [15, "ProjectionTurnsSourceProposedPlan", Migration0015],
  [16, "CanonicalizeModelSelections", Migration0016],
  [17, "ProjectionThreadsArchivedAt", Migration0017],
  [18, "ProjectionThreadsArchivedAtIndex", Migration0018],
  [19, "ProjectionSnapshotLookupIndexes", Migration0019],
  [20, "AuthAccessManagement", Migration0020],
  [21, "AuthSessionClientMetadata", Migration0021],
  [22, "AuthSessionLastConnectedAt", Migration0022],
  [23, "ProjectionThreadShellSummary", Migration0023],
  [24, "BackfillProjectionThreadShellSummary", Migration0024],
  [25, "CleanupInvalidProjectionPendingApprovals", Migration0025],
  [26, "CanonicalizeModelSelectionOptions", Migration0026],
  [27, "ProviderSessionRuntimeInstanceId", Migration0027],
  [28, "ProjectionThreadSessionInstanceId", Migration0028],
  [29, "ProjectionThreadDetailOrderingIndexes", Migration0029],
  [30, "ProjectionThreadShellArchiveIndexes", Migration0030],
  [31, "AuthAuthorizationScopes", Migration0031],
  [32, "AuthPairingProofKeyThumbprint", Migration0032],
  [33, "ProjectionThreadsSettled", Migration0033],
  [34, "ProjectionThreadsSnoozed", Migration0034],
  [35, "ProjectionThreadTitleRegeneration", Migration0035],
  [36, "ProjectionThreadsPinned", Migration0036],
  [37, "ProjectionTurnsKeysetIndex", Migration0037],
  [38, "ProjectionThreadsPinOrderKey", Migration0038],
  [39, "ProjectionProjectsDefaultThreadEnvMode", Migration0039],
  [40, "ProjectionProjectFaviconPath", Migration0040],
  [41, "AuthSessionClientConnection", Migration0041],
  [42, "ReconcileUpstreamAndSettingsAdmin", Migration0042],
  // Keep this exact identity so deployed journals can still apply their historical migration.
  [50, "ThreadAdapterLaunchBindings", Migration0050],
  [51, "RetireThreadAdapterAuthority", Migration0051],
  [52, "ProjectionThreadLinkedPullRequest", UpstreamMigration0042],
  [53, "ProjectionThreadsUnsettledAt", UpstreamMigration0043],
  [54, "ClearAutomaticProjectModelDefaults", UpstreamMigration0044],
  [55, "ProjectionProjectsAutoPull", UpstreamMigration0045],
  [56, "RepairAutomaticSettlementTimestamps", UpstreamMigration0046],
  [57, "ProjectionProjectIcon", UpstreamMigration0047],
  [58, "PairingEnrollmentClass", Migration0058],
  [59, "InteractionCommandFingerprints", Migration0059],
  [60, "ProjectionThreadBranchPullRequest", UpstreamMigration0048],
  [61, "ProjectionThreadsActiveOrderKey", UpstreamMigration0049],
  [62, "ProjectionThreadPullRequests", UpstreamMigration0050],
  [63, "ProjectionThreadMessageContext", UpstreamMigration0051],
  [64, "ProjectionThreadTitleState", UpstreamMigration0052],
  [65, "PullRequestFilesViewed", UpstreamMigration0053],
  [66, "ProjectionThreadsAutoSettleDisabledAt", UpstreamMigration0054],
  [67, "ProjectionThreadCreationSurface", Migration0067],
  [68, "OrchestrationV2", UpstreamMigration0055],
  [69, "RemoveRedundantProjectionIndexes", UpstreamMigration0056],
  [79, "ScheduledTaskWebhooks", UpstreamMigration0057],
  [80, "WebhookRelayDeliveries", UpstreamMigration0058],
  [81, "McpAppModelContext", UpstreamMigration0059],
  [82, "ThreadSnapshotWindowIndexes", UpstreamMigration0060],
  [83, "RetireBoardAndCollective", Migration0083],
  [84, "PullRequestReviewGuides", UpstreamMigration0061],
  [85, "PublishedResponseActivityIndex", Migration0085],
  [86, "ThreadFailureLookupIndex", UpstreamMigration0062],
  // Upstream 63 through 68 keep their source order after fork 86. 87 must stay
  // after 83, which still deletes from the V1 projection cursor table before 87 drops it.
  [87, "DropUnusedV1Projections", UpstreamMigration0063],
  [88, "CanonicalizeThreadPullRequestLinks", UpstreamMigration0064],
  [89, "CodexUsageNativeTurnIndex", UpstreamMigration0065],
  [90, "RepairClientSettlementTimestamps", UpstreamMigration0066],
  [91, "WebhookDedupe", UpstreamMigration0067],
  [92, "ShellStopRequestIndex", UpstreamMigration0068],
  // Upstream 69 through 72 keep their source order after fork 92.
  [93, "ThreadMessageSearch", UpstreamMigration0069],
  [94, "PeerLinks", UpstreamMigration0070],
  [95, "PeerLinkFence", UpstreamMigration0071],
  [96, "WaitingLinkRequestIndex", UpstreamMigration0072],
  // Upstream 73 through 79 keep their source order after fork 96.
  [97, "ActiveTurnItemIndexes", UpstreamMigration0073],
  [98, "ExcludeAttachmentPlaceholdersFromSearch", UpstreamMigration0074],
  [99, "SubagentDeliveryState", UpstreamMigration0075],
  [100, "ProjectionProjectsPinArchive", UpstreamMigration0076],
  [101, "RepairBooleanSettledOverride", UpstreamMigration0077],
  [102, "DropOrchestrationEventCorrelationIndex", UpstreamMigration0078],
  [103, "DelegatedRecoveryIndexes", UpstreamMigration0079],
  // Upstream 80 continues after fork 103.
  [104, "ScheduledTaskThreadMode", UpstreamMigration0080],
  // Upstream 81 through 108 keep their source order after fork 104 (constant +24 offset).
  [105, "ProjectionMessageSearchText", UpstreamMigration0081],
  [106, "TurnItemConversationIndex", UpstreamMigration0082],
  [107, "CommandReadIndexes", UpstreamMigration0083],
  [108, "LastExecutedRunIndex", UpstreamMigration0084],
  [109, "TurnItemCounts", UpstreamMigration0085],
  [110, "QueuedTurnInputIndex", UpstreamMigration0086],
  [111, "ProjectionProjectsCustomTitle", UpstreamMigration0087],
  [112, "TurnItemTypeStatusIndex", UpstreamMigration0088],
  [113, "ShellThreadReadIndexes", UpstreamMigration0089],
  [114, "AuthConnectDevices", UpstreamMigration0090],
  [115, "AuthConnectDeniedRequests", UpstreamMigration0091],
  [116, "QueuedTurnInputIndexJsonValid", UpstreamMigration0092],
  [117, "ProviderTurnAttemptIndex", UpstreamMigration0093],
  [118, "TurnItemMessageOrdinalIndex", UpstreamMigration0094],
  [119, "TurnItemInlineWorkOutput", UpstreamMigration0095],
  [120, "RepairStaleTitleRegeneration", UpstreamMigration0096],
  [121, "IssueTrackerBindings", UpstreamMigration0097],
  [122, "ActiveShellIndexIndexes", UpstreamMigration0098],
  [123, "BackgroundRecoveryIndexes", UpstreamMigration0099],
  [124, "TurnStartReadIndexes", UpstreamMigration0100],
  [125, "DelegatedTaskReadIndexes", UpstreamMigration0101],
  [126, "ThreadItemCounts", UpstreamMigration0102],
  [127, "IssueTrackerAdditionalScopes", UpstreamMigration0103],
  [128, "ProjectionProjectsTrackedFolders", UpstreamMigration0104],
  [129, "TaskFolders", UpstreamMigration0105],
  [130, "WorktreePathKeyIndex", UpstreamMigration0106],
  [131, "DeferredSlashCommandIndex", UpstreamMigration0107],
  [132, "AgentFeedback", UpstreamMigration0108],
  // Upstream 109 through 191 keep their source order after fork 132 (constant +24 offset).
  [133, "IssueTrackerAccounts", UpstreamMigration0109],
  [134, "Workflows", UpstreamMigration0110],
  [135, "SupersededRunAttemptIndex", UpstreamMigration0111],
  [136, "LayoutCommandApprovals", UpstreamMigration0112],
  [137, "WorkflowSkippedRuns", UpstreamMigration0113],
  [138, "WorkflowRunIndexes", UpstreamMigration0114],
  [139, "WorkflowRunTags", UpstreamMigration0115],
  [140, "ForkHistoryMembership", UpstreamMigration0116],
  [141, "WorkflowMailSender", UpstreamMigration0117],
  [142, "WorkflowPools", UpstreamMigration0118],
  [143, "WorkflowRunSubject", UpstreamMigration0119],
  [144, "PeerLinkReachabilityErrors", UpstreamMigration0120],
  [145, "AgentFeedbackErrorCode", UpstreamMigration0121],
  [146, "WorkflowOpenedRunReceipts", UpstreamMigration0122],
  [147, "WorkflowRunTagIndex", UpstreamMigration0123],
  [148, "PullRequestThreadIndex", UpstreamMigration0124],
  [149, "WorkflowRunReferenceLookup", UpstreamMigration0125],
  [150, "ScheduledTaskPendingOutcome", UpstreamMigration0126],
  [151, "ScheduledRunPromptIndex", UpstreamMigration0127],
  [152, "RunRestartContinuationIndex", UpstreamMigration0128],
  [153, "PendingSettleScripts", UpstreamMigration0129],
  [154, "CleanMessageSearchIndex", UpstreamMigration0130],
  [155, "WorkflowRunResultPreviews", UpstreamMigration0131],
  [156, "DropCommandReceiptSequenceIndex", UpstreamMigration0132],
  [157, "StripStoredToolOutputImageBytes", UpstreamMigration0133],
  [158, "RefreshLinkLabelSearchText", UpstreamMigration0134],
  [159, "ScheduledTaskGateScript", UpstreamMigration0135],
  [160, "DropUnusedNodeAndTurnItemIndexes", UpstreamMigration0136],
  [161, "EffectClaimIndex", UpstreamMigration0137],
  [162, "ActiveShellIndexDelegatedFrom", UpstreamMigration0138],
  [163, "TurnItemFoldPlanningIndexes", UpstreamMigration0139],
  [164, "LimitRecoveryWakeIndex", UpstreamMigration0140],
  [165, "PendingHandoffIndex", UpstreamMigration0141],
  [166, "ThreadWorktreeLookupIndex", UpstreamMigration0142],
  [167, "IssueThreadIndex", UpstreamMigration0143],
  [168, "ScheduledTaskSendMode", UpstreamMigration0144],
  [169, "SubagentResultTransferIndex", UpstreamMigration0145],
  [170, "EffectOutboxPruneIndex", UpstreamMigration0146],
  [171, "WorkflowStepThreadIndex", UpstreamMigration0147],
  [172, "HomeWidgets", UpstreamMigration0148],
  [173, "HomeWidgetInlineWorkOutput", UpstreamMigration0149],
  [174, "ActiveThreadGroupIndex", UpstreamMigration0150],
  [175, "WebhookTaskDueIndex", UpstreamMigration0151],
  [176, "GuestShareLookupIndex", UpstreamMigration0152],
  [177, "RunUpdatedEventIndex", UpstreamMigration0153],
  [178, "WorkflowRunsByWorkflowIndex", UpstreamMigration0154],
  [179, "WorkflowExpiryIndexes", UpstreamMigration0155],
  [180, "WorkflowRunningStepIndex", UpstreamMigration0156],
  [181, "FreshContextRunIndex", UpstreamMigration0157],
  [182, "WorkflowRunsParentWaitIndex", UpstreamMigration0158],
  [183, "LiveRunForkIndex", UpstreamMigration0159],
  [184, "ProjectSettledThreadsIndex", UpstreamMigration0160],
  [185, "TimelineHistoryReadIndexes", UpstreamMigration0161],
  [186, "LegacyCommandReceiptsIndex", UpstreamMigration0162],
  [187, "ThreadMessageCjkSearch", UpstreamMigration0163],
  [188, "ProviderThreadNativeIdIndex", UpstreamMigration0164],
  [189, "ProviderTurnUsageIndex", UpstreamMigration0165],
  [190, "PendingMergeBackTransferIndex", UpstreamMigration0166],
  [191, "RemoteDelegatedTaskIndex", UpstreamMigration0167],
  [192, "TurnPlanningIndexes", UpstreamMigration0168],
  [193, "LiveWindowReadIndexes", UpstreamMigration0169],
  [194, "TaskFolderBaseBranch", UpstreamMigration0170],
  [195, "DeletedThreadWorktreeIndex", UpstreamMigration0171],
  [196, "PullRequestWatchCandidateIndex", UpstreamMigration0172],
  [197, "RemoteResultIndex", UpstreamMigration0173],
  [198, "DeletedThreadIndex", UpstreamMigration0174],
  [199, "RunProviderInstanceIndex", UpstreamMigration0175],
  [200, "WorkflowStepThreadIndexes", UpstreamMigration0176],
  [201, "ProviderAutoUpdateReleases", UpstreamMigration0177],
  [202, "ScheduledTaskCreatedFrom", UpstreamMigration0178],
  [203, "ContextHandoffWindowIndex", UpstreamMigration0179],
  [204, "ScopedMessageSearchThreadTriggers", UpstreamMigration0180],
  [205, "RefreshEscapeSearchText", UpstreamMigration0181],
  [206, "WorkflowStepMessage", UpstreamMigration0182],
  [207, "DeletedThreadCleanupClaims", UpstreamMigration0183],
  [208, "LatestAuthoredMessageIndex", UpstreamMigration0184],
  [209, "FewerEventIndexWrites", UpstreamMigration0185],
  [210, "ResumingMessageIndex", UpstreamMigration0186],
  [211, "RunningNativeSubagentIndex", UpstreamMigration0187],
  [212, "RefreshMultilineInlineCodeSearchText", UpstreamMigration0188],
  [213, "SharedSessionSubagentIndexes", UpstreamMigration0189],
  [214, "LaunchNotices", UpstreamMigration0190],
  [215, "SubagentThreadIndex", UpstreamMigration0191],
] as const;

export const migrationManifest = migrationEntries.map(([id, name]) => [id, name] as const);

// Released histories that omitted upstream 90 and 91 keep their 114 through 120 identities.
// Append the omitted schemas at 121 and 122, then share the mainline continuation from 123.
const lateConnectMigrationEntries = [
  ...migrationEntries.filter(([id]) => id < 114),
  [114, "QueuedTurnInputIndexJsonValid", UpstreamMigration0092],
  [115, "ProviderTurnAttemptIndex", UpstreamMigration0093],
  [116, "TurnItemMessageOrdinalIndex", UpstreamMigration0094],
  [117, "TurnItemInlineWorkOutput", UpstreamMigration0095],
  [118, "RepairStaleTitleRegeneration", UpstreamMigration0096],
  [119, "IssueTrackerBindings", UpstreamMigration0097],
  [120, "ActiveShellIndexIndexes", UpstreamMigration0098],
  [121, "AuthConnectDevices", UpstreamMigration0090],
  [122, "AuthConnectDeniedRequests", UpstreamMigration0091],
  ...migrationEntries.filter(([id]) => id >= 123),
] as const;

// These are recorded identities from the supported fork histories. They are
// accepted journal evidence, never selectable migration implementations.
const reconciledV0028HistoricalNames = [
  [14, "ProjectionThreadsIssueLink"],
  [15, "BackfillProjectionThreadIssueLinks"],
  [16, "ProjectionThreadsIssueLink"],
  [17, "BackfillProjectionThreadIssueLinks"],
  [18, "BackfillProjectionThreadProposedPlanImplementationColumns"],
  [19, "BackfillProjectionTurnSourceProposedPlanColumns"],
  [20, "CanonicalizeModelSelections"],
  [21, "ProjectionThreadsArchivedAt"],
  [22, "ProjectionThreadsArchivedAtIndex"],
  [23, "ProjectionSnapshotLookupIndexes"],
  [24, "AuthAccessManagement"],
  [25, "AuthSessionClientMetadata"],
  [26, "AuthSessionLastConnectedAt"],
  [31, "RepairProjectionThreadShellSummary"],
  [32, "ProjectionThreadIssueLink"],
  [33, "AuthAuthorizationScopes"],
  [34, "AuthPairingProofKeyThumbprint"],
  [36, "ReconcileV0028MigrationHistories"],
] as const;
const historicalNames = new Map<number, string>([
  ...reconciledV0028HistoricalNames,
  [35, "ProjectionThreadStatusSummary"],
  [37, "ProjectionThreadRuntimeSummary"],
  [38, "ProjectionThreadProposedPlanPagingIndex"],
  [39, "ProjectionThreadsSettled"],
  [40, "SettingsAdminClients"],
  [41, "ReconcileUpstreamAndSettingsAdmin"],
  [43, "ProjectionBoardPosts"],
  [44, "ProjectionBoardPostRevisions"],
  [45, "CollectiveExpeditions"],
  [46, "CollectiveResidentRuntime"],
  [47, "CollectiveResidentTurnSettlements"],
  [48, "CollectiveWeeklyQuotaObservations"],
  [49, "CollectiveFanoutRuns"],
  [70, "ApplicationBoardEventSequenceIndex"],
]);

class UnsupportedMigrationHistoryError extends Migrator.MigrationError {
  override get [CliError.userMessage]() {
    return this.message;
  }
}

/** Selects and validates one complete fork lineage before the upstream runner admits any writes. */
export const makeMigrationLoader = Effect.fn("ForkMigrationPlan.makeMigrationLoader")(function* (
  throughId?: number,
) {
  const sql = yield* SqlClient.SqlClient;
  const tables = yield* sql<{ readonly name: string }>`
      SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'
    `.pipe(
    Effect.mapError(
      (cause) =>
        new Migrator.MigrationError({
          cause,
          kind: "Failed",
          message: "Could not inspect the fork migration journal",
        }),
    ),
  );
  const hasJournal = tables.some(({ name }) => name === "effect_sql_migrations");
  if (!hasJournal && tables.length > 0) {
    return yield* new UnsupportedMigrationHistoryError({
      kind: "Failed",
      message: "Unsupported fork migration lineage: populated database without a migration journal",
    });
  }
  const journal = !hasJournal
    ? []
    : yield* sql<{ readonly migrationId: number; readonly name: string }>`
      SELECT migration_id AS "migrationId", name FROM effect_sql_migrations
      ORDER BY migration_id ASC
    `.pipe(
        Effect.mapError(
          (cause) =>
            new Migrator.MigrationError({
              cause,
              kind: "Failed",
              message: "Could not inspect the fork migration journal",
            }),
        ),
      );
  const selectedEntries = journal.some(
    ({ migrationId, name }) => migrationId === 114 && name === "QueuedTurnInputIndexJsonValid",
  )
    ? lateConnectMigrationEntries
    : migrationEntries;
  const currentNames = new Map<number, string>(selectedEntries.map(([id, name]) => [id, name]));
  for (const row of journal) {
    if (
      currentNames.get(row.migrationId) !== row.name &&
      historicalNames.get(row.migrationId) !== row.name
    ) {
      return yield* new UnsupportedMigrationHistoryError({
        kind: "Failed",
        message: `Unsupported fork migration identity at ${row.migrationId}: ${row.name}`,
      });
    }
  }
  // Released upgrades may retain a historical prefix before the canonical
  // suffix. A historical identity cannot restart after that suffix begins.
  let canonicalSuffixStarted = false;
  for (const row of journal) {
    if (row.migrationId < 31 || row.migrationId > 41) continue;
    if (row.name === currentNames.get(row.migrationId)) {
      canonicalSuffixStarted = true;
    } else if (canonicalSuffixStarted) {
      return yield* new UnsupportedMigrationHistoryError({
        kind: "Failed",
        message: `Unsupported fork migration lineage at ${row.migrationId}: historical identity after canonical suffix`,
      });
    }
  }
  const retiredEntries = journal.filter(
    ({ migrationId }) => migrationId >= 46 && migrationId <= 49,
  );
  if (retiredEntries.length !== 0 && retiredEntries.length !== 4) {
    return yield* new UnsupportedMigrationHistoryError({
      kind: "Failed",
      message: "Unsupported fork migration lineage: incomplete retired 46 through 49 group",
    });
  }
  const latest = journal.at(-1)?.migrationId ?? 0;
  const applied = new Set(journal.map((row) => row.migrationId));
  const reconciledV0028History = reconciledV0028HistoricalNames.every(([migrationId, name]) =>
    journal.some((row) => row.migrationId === migrationId && row.name === name),
  );
  for (const [id] of migrationManifest) {
    if (id === 35 && reconciledV0028History) continue;
    if (id <= latest && !applied.has(id)) {
      return yield* new UnsupportedMigrationHistoryError({
        kind: "Failed",
        message: `Incomplete fork migration history: missing ${id}`,
      });
    }
  }
  const fresh = journal.length === 0;
  return yield* Migrator.fromRecord(
    Object.fromEntries(
      selectedEntries
        .filter(([id]) => throughId === undefined || id <= throughId)
        .map(([id, name, migration]) => [
          `${id}_${name}`,
          // Preserve the deployed 50 identity without rebuilding retired state on a fresh install.
          fresh && id === 50 ? Effect.void : migration,
        ]),
    ),
  );
});
