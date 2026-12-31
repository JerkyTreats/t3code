import {
  OrchestrationV2AgentMessage,
  type OrchestrationV2AppThread,
  type OrchestrationV2ConversationMessage,
  type OrchestrationV2PendingRuntimeRequestSummary,
  type OrchestrationV2Run,
} from "@t3tools/contracts/orchestrationV2";
import { truncate } from "@t3tools/shared/String";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type * as SqlClient from "effect/sql/SqlClient";

/** Fits a notification body, and small enough for every thread row to carry. */
const AGENT_MESSAGE_MAX_LENGTH = 160;
/** Enough Markdown to fill that line once links and markers are gone. */
const MESSAGE_SOURCE_MAX_LENGTH = 2_000;

/** Markdown as one bounded line of plain text. */
export function agentMessageText(markdown: string): string {
  const line = markdown
    .slice(0, MESSAGE_SOURCE_MAX_LENGTH)
    .replace(/^[ \t]*(?:```|~~~).*$/gm, " ")
    .replace(/!?\[([^\]\n]*)\]\([^)\n]*\)/g, "$1")
    .replace(/^[ \t]*(?:#{1,6}|>|[-*+])[ \t]+/gm, "")
    .replace(/`|~~|\*\*|(?<!\w)\*(?=\S)|(?<=\S)\*(?!\w)/g, "")
    .replace(/\s+/g, " ")
    .trim();
  return truncate(line, AGENT_MESSAGE_MAX_LENGTH - 3);
}

type SpokenMessage = Pick<
  OrchestrationV2ConversationMessage,
  "runId" | "role" | "createdBy" | "scheduledTaskId"
>;

/** A user who writes into a scheduled run, or answers it there, makes its text a conversation. */
export const speaksOnlyBySending = (
  run: Pick<OrchestrationV2Run, "id" | "agentRun">,
  messages: ReadonlyArray<SpokenMessage>,
): boolean =>
  run.agentRun?.repliesBySending === true &&
  !messages.some(
    (message) =>
      message.runId === run.id &&
      message.role === "user" &&
      message.createdBy === "user" &&
      message.scheduledTaskId === undefined,
  );

const agentMessage = (markdown: string, at: string): OrchestrationV2AgentMessage | null => {
  const text = agentMessageText(markdown);
  return text === "" ? null : { text, at };
};

/** The last text an ended agent run told the user, unless that run speaks by sending. */
export function saidInRun(
  run: Pick<OrchestrationV2Run, "id" | "agentRun" | "completedAt">,
  messages: ReadonlyArray<
    SpokenMessage & Pick<OrchestrationV2ConversationMessage, "text" | "streaming" | "updatedAt">
  >,
): OrchestrationV2AgentMessage | null {
  if (
    run.agentRun === undefined ||
    run.completedAt === null ||
    speaksOnlyBySending(run, messages)
  ) {
    return null;
  }
  const said = messages
    .filter(
      (message) =>
        message.runId === run.id &&
        message.role === "assistant" &&
        !message.streaming &&
        message.text.trim() !== "",
    )
    .toSorted(
      (left, right) =>
        DateTime.toEpochMillis(right.updatedAt) - DateTime.toEpochMillis(left.updatedAt),
    )[0];
  return said === undefined ? null : agentMessage(said.text, DateTime.formatIso(said.updatedAt));
}

export const newestAgentMessage = (
  stored: OrchestrationV2AgentMessage | null | undefined,
  said: OrchestrationV2AgentMessage | null,
): OrchestrationV2AgentMessage | null =>
  stored == null || (said !== null && said.at > stored.at) ? said : stored;

/** The message a row shows. Empty text only keeps the reply time of an agent that told nothing. */
export const shownAgentMessage = (
  ...messages: Parameters<typeof newestAgentMessage>
): OrchestrationV2AgentMessage | null => {
  const newest = newestAgentMessage(...messages);
  return newest?.text === "" ? null : newest;
};

/** Moves an agent's row for what it sent or asks. Its sending runs' own text never does. */
export const agentReplyAt = (
  replyAt: DateTime.Utc | null,
  input: {
    readonly thread: Pick<OrchestrationV2AppThread, "agentMessage">;
    readonly speaksOnlyBySending: boolean;
    readonly pendingRuntimeRequest: OrchestrationV2PendingRuntimeRequestSummary | null;
  },
): DateTime.Utc | null => {
  const sentAt = input.thread.agentMessage?.at;
  const askedAt =
    input.speaksOnlyBySending && input.pendingRuntimeRequest?.kind === "user_input"
      ? input.pendingRuntimeRequest.createdAt
      : null;
  return [sentAt === undefined ? null : DateTime.makeUnsafe(sentAt), askedAt].reduce(
    (latest, at) =>
      at === null || (latest !== null && !DateTime.isGreaterThan(at, latest)) ? latest : at,
    replyAt,
  );
};

export interface AgentShellRow {
  readonly agent_run_sends: 0 | 1 | null;
  readonly agent_said_json: string | null;
  readonly agent_question: string | null;
}

const decodeSaid = Schema.decodeEffect(Schema.fromJsonString(OrchestrationV2AgentMessage));

export const saidFromShellRow = (row: AgentShellRow) =>
  row.agent_said_json === null
    ? Effect.succeed(null)
    : decodeSaid(row.agent_said_json).pipe(
        Effect.map((said) => agentMessage(said.text, said.at)),
        Effect.orElseSucceed(() => null),
      );

/** The SQL forms of the rules above. `t` is the thread and `presented` its latest run. */
export const makeAgentRunSql = (sql: SqlClient.SqlClient) => {
  const speaksOnlyBySending = (alias: string) => {
    const run = sql.literal(alias);
    return sql`(
      json_extract(${run}.payload_json, '$.agentRun.repliesBySending') IS 1
      AND NOT EXISTS (
        SELECT 1 FROM orchestration_v2_projection_messages joined
        WHERE joined.run_id = ${run}.run_id
          AND joined.role = 'user'
          AND json_extract(joined.payload_json, '$.createdBy') = 'user'
          AND json_extract(joined.payload_json, '$.scheduledTaskId') IS NULL
      )
    )`;
  };
  const isAgentRun = sql`json_type(presented.payload_json, '$.agentRun') IS NOT NULL`;
  return {
    speaksOnlyBySending,
    /** The thread's stamp answers for a sending run, so its silent runs are never walked. */
    replyAtIsStored: sql`(
      json_extract(t.payload_json, '$.agentMessage.at') IS NOT NULL
      AND ${speaksOnlyBySending("presented")}
    )`,
    messageTellsUser: sql`NOT EXISTS (
      SELECT 1 FROM orchestration_v2_projection_runs told
      WHERE told.run_id = message.run_id AND ${speaksOnlyBySending("told")}
    )`,
    shellColumns: sql`
      ${speaksOnlyBySending("presented")} AS agent_run_sends,
      CASE WHEN ${isAgentRun}
        AND presented.completed_at IS NOT NULL
        AND NOT ${speaksOnlyBySending("presented")}
      THEN (
        SELECT json_object(
          'text', substr(json_extract(said.payload_json, '$.text'), 1, ${MESSAGE_SOURCE_MAX_LENGTH}),
          'at', said.updated_at
        )
        FROM orchestration_v2_projection_messages said
        WHERE said.run_id = presented.run_id
          AND said.role = 'assistant'
          AND said.streaming = 0
          AND trim(json_extract(said.payload_json, '$.text'), char(9, 10, 13, 32)) <> ''
        ORDER BY said.updated_at DESC, said.message_id DESC
        LIMIT 1
      ) END AS agent_said_json,
      CASE WHEN ${isAgentRun} OR json_extract(t.payload_json, '$.agentMessage.at') IS NOT NULL
      THEN (
        SELECT substr(
          json_extract(asked.payload_json, '$.questions[0].question'), 1, ${MESSAGE_SOURCE_MAX_LENGTH}
        )
        FROM orchestration_v2_projection_runtime_requests request
        JOIN orchestration_v2_projection_turn_items asked
          ON asked.node_id = request.node_id
          AND asked.type = 'user_input_request'
          AND json_extract(asked.payload_json, '$.requestId') = request.runtime_request_id
        WHERE request.thread_id = t.thread_id
          AND request.status = 'pending'
          AND request.kind = 'user_input'
        ORDER BY request.created_at DESC, request.runtime_request_id DESC
        LIMIT 1
      ) END AS agent_question`,
  };
};

/** Adds an agent's open question to the request a row waits on. */
export const withAgentQuestion = (
  request: OrchestrationV2PendingRuntimeRequestSummary | null,
  question: string | null | undefined,
): OrchestrationV2PendingRuntimeRequestSummary | null => {
  const text = question == null ? "" : agentMessageText(question);
  return request?.kind === "user_input" && text !== "" ? { ...request, question: text } : request;
};
