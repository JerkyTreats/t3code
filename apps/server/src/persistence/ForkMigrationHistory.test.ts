// oxlint-disable effecttsgo/node-builtin-import -- Fixtures build historical databases in temporary files.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";

import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import { layerFromPath as makeSqlitePersistenceLive } from "./Sqlite.ts";
import { runMigrations } from "./Migrations.ts";
import { prepareReleasedForkMigration41State } from "./Migrations/fixtures/AuthLineageFixtures.ts";
import { sessionsWithConnectColumns } from "./testkit/connectAuthColumns.ts";

const retiredHistoricalNames = [
  [43, "ProjectionBoardPosts"],
  [44, "ProjectionBoardPostRevisions"],
  [45, "CollectiveExpeditions"],
  [46, "CollectiveResidentRuntime"],
  [47, "CollectiveResidentTurnSettlements"],
  [48, "CollectiveWeeklyQuotaObservations"],
  [49, "CollectiveFanoutRuns"],
] as const;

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
  [37, "ProjectionThreadRuntimeSummary"],
  [38, "ProjectionThreadProposedPlanPagingIndex"],
  [39, "ProjectionThreadsSettled"],
  [40, "SettingsAdminClients"],
] as const;

const recordRetiredHistoricalNames = Effect.fn("recordRetiredHistoricalNames")(function* () {
  const sql = yield* SqlClient.SqlClient;

  // These deployed identities are journal evidence whose implementation bodies are retired.
  for (const [migrationId, name] of retiredHistoricalNames) {
    yield* sql`
      INSERT INTO effect_sql_migrations (migration_id, name)
      VALUES (${migrationId}, ${name})
    `;
  }
});

const prepareAcceptedFork45 = Effect.fn("prepareAcceptedFork45")(function* () {
  yield* prepareReleasedForkMigration41State();
  yield* runMigrations({ toMigrationInclusive: 45 });
  yield* recordRetiredHistoricalNames();
});

const prepareAcceptedFork51 = Effect.fn("prepareAcceptedFork51")(function* () {
  yield* prepareAcceptedFork45();
  yield* runMigrations({ toMigrationInclusive: 51 });
});

const tableNames = Effect.fn("tableNames")(function* () {
  const sql = yield* SqlClient.SqlClient;
  return yield* sql<{ readonly name: string }>`
    SELECT name
    FROM sqlite_schema
    WHERE type = 'table'
    ORDER BY name
  `;
});

const continuationColumns = Effect.fn("continuationColumns")(function* () {
  const sql = yield* SqlClient.SqlClient;
  return yield* sql<{ readonly name: string }>`
    SELECT name
    FROM pragma_table_info('projection_threads')
    WHERE name = 'linked_pull_request_json'
  `;
});

it.effect("constructs a fresh database without retired adapter tables", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const executed = yield* runMigrations();
    const tables = yield* tableNames();
    const journal = yield* sql<{
      readonly migrationId: number;
      readonly name: string;
    }>`
        SELECT migration_id AS "migrationId", name
        FROM effect_sql_migrations
        WHERE migration_id BETWEEN 46 AND 51
        ORDER BY migration_id
      `;

    assert.ok(executed.some(([migrationId]) => migrationId === 50));
    assert.deepStrictEqual(journal, [
      { migrationId: 50, name: "ThreadAdapterLaunchBindings" },
      { migrationId: 51, name: "RetireThreadAdapterAuthority" },
    ]);
    assert.ok(!tables.some(({ name }) => name === "thread_adapter_launch_bindings"));
    assert.ok(!tables.some(({ name }) => name === "thread_adapter_expired_launches"));
  }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: ":memory:" }))),
);

it.effect("preserves auth identities and migration journal evidence from accepted 51", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* prepareAcceptedFork51();
    const clientsBefore = yield* sql`
        SELECT * FROM auth_clients ORDER BY client_id
      `;
    const sessionsBefore = yield* sql`
        SELECT * FROM auth_sessions ORDER BY session_id
      `;
    const pairingLinksBefore = yield* sql`
        SELECT id, credential_digest, method, scopes, subject, label, proof_key_thumbprint,
          created_at, expires_at, consumed_at, revoked_at, revision
        FROM auth_pairing_links ORDER BY id
      `;

    yield* runMigrations();

    const clientsAfter = yield* sql`
        SELECT * FROM auth_clients ORDER BY client_id
      `;
    const sessionsAfter = yield* sql`
        SELECT * FROM auth_sessions ORDER BY session_id
      `;
    const pairingLinksAfter = yield* sql`
        SELECT id, credential_digest, method, scopes, subject, label, proof_key_thumbprint,
          created_at, expires_at, consumed_at, revoked_at, revision
        FROM auth_pairing_links ORDER BY id
      `;
    const historicalJournal = yield* sql<{
      readonly migrationId: number;
      readonly name: string;
    }>`
        SELECT migration_id AS "migrationId", name
        FROM effect_sql_migrations
        WHERE migration_id BETWEEN 31 AND 49
        ORDER BY migration_id
      `;

    assert.deepStrictEqual(clientsAfter, clientsBefore);
    assert.deepStrictEqual(sessionsAfter, sessionsWithConnectColumns(sessionsBefore));
    assert.deepStrictEqual(pairingLinksAfter, pairingLinksBefore);
    const existingGrantClasses = yield* sql<{ readonly managementClass: string | null }>`
      SELECT client_management_class AS "managementClass" FROM auth_pairing_links ORDER BY id
    `;
    assert.deepStrictEqual(existingGrantClasses, [{ managementClass: null }]);
    assert.deepStrictEqual(historicalJournal, [
      { migrationId: 31, name: "RepairProjectionThreadShellSummary" },
      { migrationId: 32, name: "ProjectionThreadIssueLink" },
      { migrationId: 33, name: "AuthAuthorizationScopes" },
      { migrationId: 34, name: "AuthPairingProofKeyThumbprint" },
      { migrationId: 35, name: "ProjectionThreadStatusSummary" },
      { migrationId: 36, name: "ReconcileV0028MigrationHistories" },
      { migrationId: 37, name: "ProjectionThreadRuntimeSummary" },
      { migrationId: 38, name: "ProjectionThreadProposedPlanPagingIndex" },
      { migrationId: 39, name: "ProjectionThreadsSettled" },
      { migrationId: 40, name: "SettingsAdminClients" },
      { migrationId: 41, name: "ReconcileUpstreamAndSettingsAdmin" },
      { migrationId: 42, name: "ReconcileUpstreamAndSettingsAdmin" },
      ...retiredHistoricalNames.map(([migrationId, name]) => ({ migrationId, name })),
    ]);
  }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: ":memory:" }))),
);

it.effect("cleans retired adapter state when upgrading a pre-50 history", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* prepareAcceptedFork45();
    yield* runMigrations({ toMigrationInclusive: 50 });
    yield* sql`
        INSERT INTO thread_adapter_launch_bindings (
          launch_key,
          project_id,
          created_at,
          last_used_at
        ) VALUES (
          'synthetic-launch',
          'synthetic-project',
          '2026-01-05T00:00:00.000Z',
          '2026-01-05T00:00:00.000Z'
        )
      `;
    yield* sql`
        INSERT INTO auth_clients (
          client_id,
          label,
          device_type,
          granted_scopes,
          created_at
        ) VALUES (
          'synthetic-retired-client',
          'Synthetic retired client',
          'bot',
          '["thread-adapter:operate"]',
          '2026-01-05T00:00:00.000Z'
        )
      `;
    yield* sql`
        INSERT INTO auth_sessions (
          session_id,
          client_id,
          subject,
          scopes,
          method,
          client_device_type,
          issued_at,
          expires_at
        ) VALUES (
          'synthetic-retired-session',
          'synthetic-retired-client',
          'synthetic-retired-subject',
          '["thread-adapter:operate"]',
          'synthetic-test',
          'bot',
          '2026-01-05T00:00:00.000Z',
          '2027-01-05T00:00:00.000Z'
        )
      `;
    yield* sql`
        INSERT INTO auth_pairing_links (
          id,
          credential_digest,
          method,
          scopes,
          subject,
          created_at,
          expires_at
        ) VALUES (
          'synthetic-retired-pairing',
          'synthetic-retired-digest',
          'synthetic-test',
          '["thread-adapter:operate"]',
          'synthetic-retired-subject',
          '2026-01-05T00:00:00.000Z',
          '2027-01-05T00:00:00.000Z'
        )
      `;

    yield* runMigrations();

    const tables = yield* tableNames();
    const retiredClients = yield* sql`
        SELECT client_id FROM auth_clients WHERE client_id = 'synthetic-retired-client'
      `;
    const retiredSessions = yield* sql`
        SELECT session_id FROM auth_sessions WHERE session_id = 'synthetic-retired-session'
      `;
    const retiredPairingLinks = yield* sql`
        SELECT id FROM auth_pairing_links WHERE id = 'synthetic-retired-pairing'
      `;
    const survivingSessions = yield* sql<{ readonly sessionId: string }>`
        SELECT session_id AS "sessionId"
        FROM auth_sessions
        WHERE session_id = 'synthetic-scoped-session'
      `;

    assert.deepStrictEqual(retiredClients, []);
    assert.deepStrictEqual(retiredSessions, []);
    assert.deepStrictEqual(retiredPairingLinks, []);
    assert.deepStrictEqual(survivingSessions, [{ sessionId: "synthetic-scoped-session" }]);
    assert.ok(!tables.some(({ name }) => name === "thread_adapter_launch_bindings"));
    assert.ok(!tables.some(({ name }) => name === "thread_adapter_expired_launches"));
  }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: ":memory:" }))),
);

it.effect("rejects a wrong historical name before continuation writes", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* prepareAcceptedFork51();
    yield* sql`
        UPDATE effect_sql_migrations
        SET name = 'WrongForkMigration'
        WHERE migration_id = 41
      `;

    const error = yield* Effect.flip(runMigrations());

    assert.match(error.message, /Unsupported fork migration identity at 41/);
    assert.deepStrictEqual(yield* continuationColumns(), []);
  }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: ":memory:" }))),
);

it.effect("rejects an unknown journal identity before continuation writes", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* prepareAcceptedFork51();
    yield* sql`
        INSERT INTO effect_sql_migrations (migration_id, name)
        VALUES (58, 'UnknownForkMigration')
      `;

    const error = yield* Effect.flip(runMigrations());

    assert.match(error.message, /Unsupported fork migration identity at 58/);
    assert.deepStrictEqual(yield* continuationColumns(), []);
  }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: ":memory:" }))),
);

it.effect("continues a released reconciled v0.0.28 journal", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* runMigrations({ toMigrationInclusive: 51 });
    for (const [migrationId, name] of reconciledV0028HistoricalNames) {
      yield* sql`
        UPDATE effect_sql_migrations
        SET name = ${name}
        WHERE migration_id = ${migrationId}
      `;
    }
    yield* sql`DELETE FROM effect_sql_migrations WHERE migration_id = 35`;

    const executed = yield* runMigrations();
    const latest = yield* sql<{ readonly migrationId: number; readonly name: string }>`
      SELECT migration_id AS "migrationId", name
      FROM effect_sql_migrations
      ORDER BY migration_id DESC
      LIMIT 1
    `;

    assert.deepStrictEqual(
      executed.map(([migrationId]) => migrationId),
      [
        52, 53, 54, 55, 56, 57, 58, 59, 60, 61, 62, 63, 64, 65, 66, 67, 68, 69, 79, 80, 81, 82, 83,
        84, 85, 86, 87, 88, 89, 90, 91, 92, 93, 94, 95, 96, 97, 98, 99, 100, 101, 102, 103, 104,
        105, 106, 107, 108, 109, 110, 111, 112, 113, 114, 115, 116, 117, 118, 119, 120, 121, 122,
        123, 124, 125, 126, 127, 128, 129, 130, 131, 132, 133, 134, 135, 136, 137, 138, 139, 140,
        141, 142, 143, 144, 145, 146, 147, 148, 149, 150, 151, 152, 153, 154, 155, 156, 157, 158,
        159, 160, 161, 162, 163, 164, 165, 166, 167, 168, 169, 170, 171, 172, 173, 174, 175, 176,
        177, 178, 179, 180, 181, 182, 183, 184, 185, 186, 187, 188, 189, 190, 191, 192, 193, 194,
        195, 196, 197, 198, 199, 200, 201, 202, 203, 204, 205, 206, 207, 208, 209, 210, 211, 212,
        213, 214, 215,
      ],
    );
    assert.deepStrictEqual(latest, [{ migrationId: 215, name: "SubagentThreadIndex" }]);
  }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: ":memory:" }))),
);

it.effect("rejects a missing migration 35 when the marker lacks its released prefix", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* runMigrations({ toMigrationInclusive: 51 });
    yield* sql`DELETE FROM effect_sql_migrations WHERE migration_id = 35`;
    yield* sql`
      UPDATE effect_sql_migrations
      SET name = 'ReconcileV0028MigrationHistories'
      WHERE migration_id = 36
    `;

    const error = yield* Effect.flip(runMigrations());

    assert.match(error.message, /Unsupported fork migration lineage at 36/);
    assert.deepStrictEqual(yield* continuationColumns(), []);
  }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: ":memory:" }))),
);

it.effect("reopens an initialized file database without applying more migrations", () => {
  const tempDir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "t3-fork-history-"));
  const dbPath = NodePath.join(tempDir, "state.sqlite");
  const persistenceLayer = makeSqlitePersistenceLive(dbPath).pipe(
    Layer.provide(NodeServices.layer),
  );

  return Effect.gen(function* () {
    const firstJournal = yield* Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* sql`
        INSERT INTO projection_projects (
          project_id,
          title,
          workspace_root,
          scripts_json,
          created_at,
          updated_at
        ) VALUES (
          'synthetic-reopen-project',
          'Synthetic reopen project',
          '/synthetic/workspace',
          '{}',
          '2026-01-06T00:00:00.000Z',
          '2026-01-06T00:00:00.000Z'
        )
      `;
      return yield* sql<{ readonly migrationId: number; readonly name: string }>`
        SELECT migration_id AS "migrationId", name
        FROM effect_sql_migrations
        ORDER BY migration_id
      `;
    }).pipe(Effect.provide(persistenceLayer));

    yield* Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const executed = yield* runMigrations();
      const secondJournal = yield* sql<{
        readonly migrationId: number;
        readonly name: string;
      }>`
        SELECT migration_id AS "migrationId", name
        FROM effect_sql_migrations
        ORDER BY migration_id
      `;
      const projects = yield* sql<{ readonly projectId: string }>`
        SELECT project_id AS "projectId"
        FROM projection_projects
        WHERE project_id = 'synthetic-reopen-project'
      `;

      assert.deepStrictEqual(executed, []);
      assert.deepStrictEqual(secondJournal, firstJournal);
      assert.deepStrictEqual(projects, [{ projectId: "synthetic-reopen-project" }]);
    }).pipe(Effect.provide(persistenceLayer));
  }).pipe(
    Effect.ensuring(Effect.sync(() => NodeFS.rmSync(tempDir, { recursive: true, force: true }))),
  );
});

it.effect.each([58, 59] as const)(
  "continues and reopens a synthetic migration %s database",
  (lineageId) => {
    const tempDir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "t3-fork-lineage-"));
    const dbPath = NodePath.join(tempDir, "state.sqlite");
    const rawLayer = NodeSqliteClient.layer({ filename: dbPath });
    const persistenceLayer = makeSqlitePersistenceLive(dbPath).pipe(
      Layer.provide(NodeServices.layer),
    );

    const readState = Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const journal = yield* sql<{ readonly migrationId: number; readonly name: string }>`
        SELECT migration_id AS "migrationId", name
        FROM effect_sql_migrations
        WHERE migration_id >= 58
        ORDER BY migration_id
      `;
      const receipts = yield* sql<{ readonly payloadFingerprint: string | null }>`
        SELECT payload_fingerprint AS "payloadFingerprint"
        FROM orchestration_command_receipts
        WHERE command_id = 'synthetic-command'
      `;
      return { journal, receipts };
    });

    return Effect.gen(function* () {
      yield* Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        yield* runMigrations({ toMigrationInclusive: lineageId });
        yield* sql`
          INSERT INTO orchestration_command_receipts (
            command_id, aggregate_kind, aggregate_id, accepted_at,
            result_sequence, status
          ) VALUES (
            'synthetic-command', 'thread', 'synthetic-thread',
            '2026-01-01T00:00:00.000Z', 1, 'accepted'
          )
        `;
        if (lineageId === 59) {
          yield* sql`
            UPDATE orchestration_command_receipts
            SET payload_fingerprint = 'synthetic-fingerprint'
            WHERE command_id = 'synthetic-command'
          `;
        }
      }).pipe(Effect.provide(rawLayer));

      const upgraded = yield* readState.pipe(Effect.provide(persistenceLayer));
      assert.deepStrictEqual(upgraded.journal[0], {
        migrationId: 58,
        name: "PairingEnrollmentClass",
      });
      assert.deepStrictEqual(upgraded.journal[1], {
        migrationId: 59,
        name: "InteractionCommandFingerprints",
      });
      assert.deepStrictEqual(upgraded.journal.at(-1), {
        migrationId: 215,
        name: "SubagentThreadIndex",
      });
      assert.deepStrictEqual(upgraded.receipts, [
        { payloadFingerprint: lineageId === 59 ? "synthetic-fingerprint" : null },
      ]);

      const reopened = yield* readState.pipe(Effect.provide(persistenceLayer));
      assert.deepStrictEqual(reopened, upgraded);
    }).pipe(
      Effect.ensuring(Effect.sync(() => NodeFS.rmSync(tempDir, { recursive: true, force: true }))),
    );
  },
);
