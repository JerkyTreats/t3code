import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import { ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { PersistentAgentId } from "@t3tools/contracts/persistentAgents";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Result from "effect/Result";

import * as ServerConfig from "../config.ts";
import * as AgentCatalog from "./AgentCatalog.ts";

const projectId = ProjectId.make("agent-project");
const otherProject = ProjectId.make("other-project");
const homeThreadId = ThreadId.make("home");
const home = { id: homeThreadId, projectId };
const input = {
  projectId,
  homeThreadId,
  name: "Engineering",
  instructions: "Review designs.",
  memory: "Focus on the public API.",
  allowDelegation: false,
  existing: null,
};
const layer = ServerConfig.layerTest(process.cwd(), { prefix: "t3-agent-catalog-" }).pipe(
  Layer.provideMerge(NodeServices.layer),
);
const openCatalog = AgentCatalog.AgentCatalog.pipe(Effect.provide(AgentCatalog.layer));
const file = Effect.gen(function* () {
  const path = yield* Path.Path;
  return path.join((yield* ServerConfig.ServerConfig).stateDir, "persistent-agents.json");
});

it.effect("serializes competing writes and reloads only the winning revision", () =>
  Effect.gen(function* () {
    const catalog = yield* openCatalog;
    const created = yield* catalog.save(input);
    const attempts = yield* Effect.forEach(
      ["First", "Second"],
      (memory) => catalog.save({ ...input, existing: created, memory }).pipe(Effect.result),
      { concurrency: "unbounded" },
    );
    const winners = attempts.filter(Result.isSuccess);
    assert.strictEqual(winners.length, 1);
    const saved = yield* catalog.read(created);
    assert.deepStrictEqual(saved, winners[0]?.success);
    assert.strictEqual(saved.revision, 2);
    if ((yield* HostProcess.Platform) !== "win32") {
      const fs = yield* FileSystem.FileSystem;
      assert.strictEqual((yield* fs.stat(yield* file)).mode & 0o777, 0o600);
    }
    yield* Effect.flip(catalog.remove(created));
    const reopened = yield* openCatalog;
    assert.deepStrictEqual(yield* reopened.forThread(home), saved);
    assert.deepStrictEqual(yield* reopened.list({ projectId }), [
      {
        id: created.id,
        projectId,
        homeThreadId,
        name: input.name,
        allowDelegation: false,
        revision: 2,
      },
    ]);
    const cleared = yield* reopened.save({ ...input, memory: "", existing: saved });
    assert.strictEqual((yield* (yield* openCatalog).read(cleared)).memory, "");
  }).pipe(Effect.provide(layer)),
);

it.effect(
  "a moved thread can serve its new project independently of the original project's cleanup",
  () =>
    Effect.gen(function* () {
      const catalog = yield* openCatalog;
      const fs = yield* FileSystem.FileSystem;
      yield* catalog.removeProject(otherProject);
      assert.isFalse(yield* fs.exists(yield* file));
      const original = yield* catalog.save(input);
      const moved = yield* catalog.save({
        ...input,
        projectId: otherProject,
        memory: "New project.",
      });
      const movedHome = { ...home, projectId: otherProject };
      const reopened = yield* openCatalog;
      assert.deepStrictEqual(yield* reopened.listProjectIds, [projectId, otherProject]);
      assert.deepStrictEqual(yield* reopened.forThread(home), original);
      assert.deepStrictEqual(yield* reopened.forThread(movedHome), moved);
      yield* reopened.removeProject(projectId);
      const cleaned = yield* openCatalog;
      assert.deepStrictEqual(yield* cleaned.listProjectIds, [otherProject]);
      assert.isUndefined(yield* cleaned.forThread(home));
      assert.deepStrictEqual(yield* cleaned.forThread(movedHome), moved);
      yield* Effect.flip(cleaned.read(original));
    }).pipe(Effect.provide(layer)),
);

it.effect(
  "keeps home ownership unique and scopes edits, relinks and child bindings to the project",
  () =>
    Effect.gen(function* () {
      const catalog = yield* openCatalog;
      const first = yield* catalog.save({ ...input, allowDelegation: true });
      const child = { id: ThreadId.make("child"), projectId, persistentAgentId: first.id };
      const replacement = ThreadId.make("replacement");
      yield* Effect.flip(catalog.save({ ...input, name: "Other" }));
      yield* Effect.flip(
        catalog.save({ ...input, homeThreadId: replacement, name: "ENGINEERING" }),
      );
      yield* Effect.flip(catalog.save({ ...input, projectId: otherProject, existing: first }));
      yield* Effect.flip(catalog.read({ ...first, projectId: otherProject }));
      yield* Effect.flip(catalog.remove({ ...first, projectId: otherProject }));
      assert.deepStrictEqual(yield* catalog.list({ projectId: otherProject }), []);
      assert.isUndefined(yield* catalog.forThread({ ...home, projectId: otherProject }));
      yield* Effect.flip(catalog.forThread({ ...child, projectId: otherProject }));
      const moved = yield* catalog.save({
        ...input,
        homeThreadId: replacement,
        allowDelegation: true,
        existing: first,
      });
      assert.isUndefined(yield* catalog.forThread(home));
      assert.deepStrictEqual(yield* catalog.forThread(child), moved);
      assert.deepStrictEqual(yield* catalog.forThread({ id: replacement, projectId }), moved);
      const disabled = yield* catalog.save({
        ...input,
        homeThreadId: replacement,
        existing: moved,
      });
      assert.deepStrictEqual(yield* catalog.forThread({ id: replacement, projectId }), disabled);
      assert.isUndefined(yield* catalog.forThread(child));
      yield* catalog.remove(disabled);
      const another = yield* catalog.save(input);
      const restarted = yield* openCatalog;
      assert.deepStrictEqual(yield* restarted.forThread(home), another);
      assert.isUndefined(yield* restarted.forThread(child));
      assert.isUndefined(yield* restarted.forThread({ ...home, persistentAgentId: first.id }));
    }).pipe(Effect.provide(layer)),
);

it.effect(
  "rejects oversized rendered context and publishes no changes on a failed replacement",
  () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const catalog = yield* openCatalog;
      const error = yield* Effect.flip(catalog.save({ ...input, memory: "🍊".repeat(1000) }));
      assert.include(error.message, "4000");
      yield* fs.makeDirectory(yield* file);
      yield* Effect.flip(catalog.save(input));
      assert.deepStrictEqual(yield* catalog.list({ projectId }), []);
      assert.isUndefined(yield* catalog.forThread(home));
    }).pipe(Effect.provide(layer)),
);

it.effect(
  "preserves a damaged catalog, refuses explicit bindings and lets ordinary turns run",
  () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const id = PersistentAgentId.make("stored");
      const agent = { ...input, id, revision: 1 };
      const filename = yield* file;
      for (const invalid of [
        "{",
        JSON.stringify({ version: 1, agents: [agent, { ...agent, id: "other", name: "Other" }] }),
        " ".repeat(1024 * 1024) + JSON.stringify({ version: 1, agents: [] }),
      ]) {
        yield* fs.writeFileString(filename, invalid);
        const catalog = yield* openCatalog;
        yield* Effect.flip(catalog.listProjectIds);
        yield* Effect.flip(catalog.removeProject(projectId));
        yield* Effect.flip(catalog.list({ projectId }));
        yield* Effect.flip(catalog.read(agent));
        yield* Effect.flip(catalog.save(input));
        yield* Effect.flip(catalog.remove(agent));
        yield* Effect.flip(catalog.forThread({ ...home, persistentAgentId: id }));
        assert.isUndefined(yield* catalog.forThread(home));
        assert.strictEqual(yield* fs.readFileString(filename), invalid);
      }
    }).pipe(Effect.provide(layer)),
);

it.effect(
  "serves indexed lookups at capacity and keeps the previous snapshot when a save exceeds 1 MiB",
  () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const filename = yield* file;
      // Each ASCII record plus its comma occupies 2 KiB. Leave room for the envelope.
      const agents = Array.from({ length: 511 }, (_, i) => {
        const agent = {
          projectId,
          homeThreadId: ThreadId.make(`home-${i}`),
          id: PersistentAgentId.make(`agent-${i}`),
          revision: 1,
          name: `Agent ${i}`,
          allowDelegation: true,
          instructions: "",
          memory: "",
        };
        return { ...agent, memory: "x".repeat(2047 - JSON.stringify(agent).length) };
      });
      const contents = JSON.stringify({ version: 1, agents });
      yield* fs.writeFileString(filename, contents);
      const catalog = yield* openCatalog;
      const error = yield* Effect.flip(catalog.save({ ...input, memory: "y".repeat(2300) }));
      assert.include(error.message, "1 MiB");
      assert.strictEqual(yield* fs.readFileString(filename), contents);
      yield* fs.remove(filename);
      assert.isUndefined(yield* catalog.forThread(home));
      assert.deepStrictEqual(
        yield* catalog.forThread({ id: ThreadId.make("home-510"), projectId }),
        agents.at(-1),
      );
    }).pipe(Effect.provide(layer)),
);
