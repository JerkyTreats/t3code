import { assert, it } from "@effect/vitest";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Effect from "effect/Effect";
import * as CliError from "effect/cli/CliError";
import * as SqlClient from "effect/sql/SqlClient";
import { EnvironmentId, MessageId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { serializeAssistantCitation } from "@t3tools/shared/assistantCitations";
import { BUILD_MIGRATION_HEAD, runMigrations } from "./Migrations.ts";

it.effect("reports a newer journal identity to the CLI and permits a lower partial target", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* runMigrations();
    assert.deepStrictEqual(yield* runMigrations({ toMigrationInclusive: 68 }), []);
    const newerMigrationId = BUILD_MIGRATION_HEAD + 1;
    yield* sql`
      INSERT INTO effect_sql_migrations (migration_id, name)
      VALUES (${newerMigrationId}, 'NewerV2Migration')
    `;

    const failure = yield* Effect.flip(runMigrations());
    assert.equal(failure._tag, "MigrationError");
    assert.equal(
      failure.message,
      `Unsupported fork migration identity at ${newerMigrationId}: NewerV2Migration`,
    );
    assert.equal(CliError.getUserMessage(failure), failure.message);
  }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: ":memory:" }))),
);

it.effect("seeks one webhook task's claimed deliveries in delivery order", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* runMigrations();
    const rows = yield* sql<{ readonly detail: string }>`
        EXPLAIN QUERY PLAN
        SELECT delivery_id, task_json, request_json, state FROM scheduled_task_webhook_pending
        WHERE task_id = 'task' AND state IN ('dispatching', 'running', 'completed', 'failed')
        ORDER BY due_at, rowid LIMIT 1
      `;
    const details = rows.map((row) => row.detail);
    assert.isTrue(
      details.some(
        (detail) => detail.includes("idx_webhook_pending_task_due") && detail.includes("task_id=?"),
      ),
      details.join("\n"),
    );
    assert.isFalse(
      details.some((detail) => detail.includes("TEMP B-TREE")),
      details.join("\n"),
    );
  }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: ":memory:" }))),
);

it.effect("seeks the provider thread that owns a native id, past malformed payloads", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* runMigrations({ toMigrationInclusive: 187 });
    yield* sql`
        INSERT INTO orchestration_v2_projection_provider_threads
          (provider_thread_id, thread_id, provider, status, updated_at, payload_json, driver, provider_instance_id)
        VALUES
          ('owned', 'thread-a', 'codex', 'idle', '2026-01-01', '{"nativeThreadRef":{"nativeId":"n1"}}', 'codex', 'codex'),
          ('broken', 'thread-b', 'codex', 'idle', '2026-01-01', 'not json', 'codex', 'codex')
      `;
    yield* runMigrations();
    const rows = yield* sql<{ readonly detail: string }>`
        EXPLAIN QUERY PLAN
        SELECT 1 FROM orchestration_v2_projection_provider_threads
        WHERE driver = 'codex'
          AND provider_instance_id = 'codex'
          AND thread_id IS NOT 'thread-c'
          AND (
            CASE
              WHEN json_valid(payload_json) THEN json_extract(payload_json, '$.nativeThreadRef.nativeId')
            END
          ) = 'n1'
        LIMIT 1
      `;
    const details = rows.map((row) => row.detail).join("\n");
    assert.include(details, "orchestration_v2_projection_provider_threads_native_id_idx");
    assert.include(details, "<expr>=?");
  }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: ":memory:" }))),
);

it.effect("builds the authored and resuming message indexes past a malformed user message", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* runMigrations({ toMigrationInclusive: 207 });
    yield* sql`
        INSERT INTO orchestration_v2_projection_messages
          (message_id, thread_id, role, streaming, created_at, updated_at, payload_json)
        VALUES ('broken', 'thread-a', 'user', 0, '2026-01-01', '2026-01-01', 'not json')
      `;

    yield* runMigrations({ toMigrationInclusive: 210 });

    const indexes = yield* sql`PRAGMA index_list(orchestration_v2_projection_messages)`;
    assert.includeMembers(
      indexes.map((index) => index.name),
      [
        "orchestration_v2_projection_messages_latest_authored_idx",
        "orchestration_v2_projection_messages_resuming_idx",
      ],
    );
  }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: ":memory:" }))),
);

it.effect("refreshes the search text of settled messages with multiline or quoted code", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* runMigrations({ toMigrationInclusive: 211 });
    const code = "Find `before\nold\\_東京\nafter`.";
    const stale = "Find `before\nold_東京\nafter`.";
    const quote = serializeAssistantCitation({
      version: 1,
      environmentId: EnvironmentId.make("environment"),
      threadId: ThreadId.make("thread"),
      messageId: MessageId.make("message"),
      text: "東京",
      start: 0,
      end: 2,
      prefix: "",
      suffix: "",
    });
    const insert = (id: string, streaming: number, text: string, searchText: string | null) => sql`
        INSERT INTO orchestration_v2_projection_messages (
          message_id, thread_id, role, streaming, created_at, updated_at, payload_json, search_text
        ) VALUES (
          ${id}, 'thread', 'user', ${streaming}, '2026-12-01T00:00:00.000Z',
          '2026-12-01T00:00:00.000Z', ${JSON.stringify({ text })}, ${searchText}
        )
      `;
    yield* insert("code", 0, code, stale);
    yield* insert("quote", 0, `See \`${quote}\`.`, null);
    yield* insert("streaming", 1, code, stale);

    yield* runMigrations({ toMigrationInclusive: 212 });

    const rows = yield* sql`
        SELECT message_id, search_text, cjk_bigrams
        FROM orchestration_v2_projection_messages ORDER BY message_id
      `;
    assert.deepStrictEqual(rows, [
      { message_id: "code", search_text: null, cjk_bigrams: "東京" },
      { message_id: "quote", search_text: "See `東京`.", cjk_bigrams: "東京" },
      { message_id: "streaming", search_text: stale, cjk_bigrams: null },
    ]);
  }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: ":memory:" }))),
);

it.effect("strips image bytes stored before #49136 from tool rows with a viewedImagePath", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* runMigrations({ toMigrationInclusive: 155 });
    const data = "iVBORw0KGgo".padEnd(4096, "A");
    const payload = {
      id: "item-read",
      threadId: "thread-1",
      type: "dynamic_tool",
      status: "completed",
      toolName: "Read",
      viewedImagePath: "/repo/shot.png",
      input: { file_path: "/repo/shot.png" },
      output: {
        content: [{ type: "image", source: { type: "base64", data, media_type: "image/png" } }],
        structuredContent: { type: "image", file: { type: "image/png", sizeBytes: 3072 } },
      },
    };
    yield* sql`
        INSERT INTO orchestration_v2_projection_turn_items (
          turn_item_id, thread_id, ordinal, type, status, updated_at, payload_json
        )
        VALUES (
          'item-read', 'thread-1', 1, 'dynamic_tool', 'completed',
          '2026-12-01T00:00:00.000Z', ${JSON.stringify(payload)}
        )
      `;
    yield* sql`
        INSERT INTO orchestration_events (
          event_id, aggregate_kind, stream_id, stream_version, event_type, occurred_at,
          command_id, causation_event_id, correlation_id, actor_kind, payload_json, metadata_json,
          application_event_version
        )
        VALUES (
          'event-read', 'thread', 'thread-1', 0, 'turn-item.updated', '2026-12-01T00:00:00.000Z',
          NULL, NULL, NULL, 'provider', ${JSON.stringify(payload)}, '{}', 2
        )
      `;

    yield* runMigrations();

    const [row] = yield* sql<{ readonly payload_json: string }>`
        SELECT payload_json FROM orchestration_v2_projection_turn_items
        WHERE turn_item_id = 'item-read'
      `;
    const source = JSON.parse(row!.payload_json).output.content[0].source;
    assert.isUndefined(source.data);
    assert.strictEqual(source.sizeBytes, 3072);
    const [event] = yield* sql<{ readonly payload_json: string }>`
        SELECT payload_json FROM orchestration_events WHERE event_id = 'event-read'
      `;
    assert.deepStrictEqual(JSON.parse(event!.payload_json), JSON.parse(row!.payload_json));
  }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: ":memory:" }))),
);
