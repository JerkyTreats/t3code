import type { ProviderThreadId, ThreadId } from "@t3tools/contracts/baseSchemas";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import { sentMessageFromToolItem } from "@t3tools/shared/toolOutput";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { makeAgentRunSql } from "./agentRuns.ts";

/** Enough of one run's visible replies; the quotation keeps only the end of them. */
const MAX_REPLIES = 20;

const decodeOutput = Schema.decodeEffect(Schema.fromJsonString(Schema.Unknown));

/**
 * Reads what the user last saw from a thread's scheduled sessions since the conversation last ran.
 * Runs that showed nothing are passed over. The newest run that showed something decides: when it
 * has no finished reply the result is empty, so a "yes" is never tied to an older offer.
 */
export const makeScheduledReport = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const { speaksOnlyBySending } = makeAgentRunSql(sql);

  return Effect.fn("ScheduledReport.read")(function* (input: {
    readonly threadId: ThreadId;
    /** The conversation's own session, which never saw the scheduled runs. */
    readonly conversation: ProviderThreadId;
    readonly beforeOrdinal: number;
  }) {
    const rows = yield* sql<{
      readonly run_id: string;
      readonly text: string | null;
      readonly finished: 0 | 1;
      readonly tool_name: string | null;
      readonly output: string | null;
    }>`
      SELECT run.run_id,
        CASE item.type
          WHEN 'assistant_message' THEN json_extract(item.payload_json, '$.text')
          WHEN 'user_input_request' THEN json_extract(item.payload_json, '$.questions[0].question')
        END AS text,
        (item.type = 'user_input_request' OR (run.status = 'completed' AND item.status = 'completed'
          AND coalesce(json_extract(item.payload_json, '$.phase'), 'final_answer') = 'final_answer'
        )) AS finished,
        json_extract(item.payload_json, '$.toolName') AS tool_name,
        CASE item.type WHEN 'dynamic_tool' THEN item.payload_json -> '$.output' END AS output
      FROM orchestration_v2_projection_runs run
      JOIN orchestration_v2_projection_turn_items item
        ON item.run_id = run.run_id AND item.provider_thread_id = run.provider_thread_id
      WHERE run.thread_id = ${input.threadId}
        AND run.ordinal < ${input.beforeOrdinal}
        AND run.ordinal > coalesce((
          SELECT max(own.ordinal) FROM orchestration_v2_projection_runs own
          WHERE own.thread_id = ${input.threadId}
            AND own.provider_thread_id = ${input.conversation}
            AND own.ordinal < ${input.beforeOrdinal}
        ), 0)
        AND (
          (item.type = 'assistant_message' AND trim(json_extract(item.payload_json, '$.text')) <> ''
            AND NOT ${speaksOnlyBySending("run")})
          -- A question sent with a message, which the user may answer in their own next message.
          OR (item.type = 'user_input_request' AND ${speaksOnlyBySending("run")})
          -- A sent message or page always sets inline_work_output, so other tool bodies stay unread.
          OR (item.type = 'dynamic_tool' AND item.status = 'completed' AND item.inline_work_output = 1
            AND (item.payload_json LIKE '%sentMessage%' OR item.payload_json LIKE '%htmlRender%'))
        )
      ORDER BY run.ordinal DESC, item.ordinal DESC
      LIMIT ${MAX_REPLIES}
    `.pipe(NodeSqliteClient.readOnly);
    const newest = rows[0]?.run_id;
    const replies: Array<string> = [];
    for (const row of rows) {
      if (row.run_id !== newest) break;
      const reply =
        row.text ??
        (row.output === null
          ? undefined
          : sentMessageFromToolItem({
              toolName: row.tool_name,
              output: yield* decodeOutput(row.output),
            }));
      if (row.finished === 1 && reply !== undefined) replies.unshift(reply.trim());
    }
    return replies.join("\n\n");
  });
});
