import { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import { expect, it } from "vite-plus/test";

import { agentEditorAccess, agentEditorExit } from "./agent-editor-state";

it("keeps the selected draft across reconnects and drops it on confirmed denial", () => {
  const projectId = ProjectId.make("project");
  const first = { environmentId: EnvironmentId.make("first"), projectId };
  const second = { environmentId: EnvironmentId.make("second"), projectId };
  const connected = [first, second];
  const live = { focused: true, synced: true, allowed: true, denied: false };
  const selected = agentEditorAccess(first, connected, live)!;
  expect(selected.ready).toBe(true);
  const suspended = { key: selected.key, ready: false };
  expect(agentEditorAccess(first, [second], live)).toEqual(suspended);
  expect(agentEditorAccess(first, connected, { ...live, allowed: false })).toEqual(suspended);
  expect(agentEditorAccess(first, connected, { ...live, synced: false })).toEqual(suspended);
  expect(agentEditorAccess(first, connected, { ...live, focused: false })).toEqual(suspended);
  expect(agentEditorAccess(first, [first], live)).toEqual(selected);
  expect(agentEditorAccess(second, connected, live)?.key).not.toBe(selected.key);
  expect(agentEditorAccess(first, connected, { ...live, allowed: false, denied: true })).toBeNull();
});

it("guards leaving a draft until the user confirms or the pending write finishes", () => {
  const draft = {
    existing: null,
    name: "",
    homeThreadId: null,
    instructions: "",
    memory: "",
    allowDelegation: false,
  };
  expect(agentEditorExit({ draft, busy: false })).toBe("leave");
  const edited = { ...draft, memory: "Release checklist" };
  expect(agentEditorExit({ draft: edited, busy: false })).toBe("confirm");
  expect(agentEditorExit({ draft: edited, busy: true })).toBe("wait");
  expect(agentEditorExit({ draft: null, busy: false })).toBe("leave");
});
