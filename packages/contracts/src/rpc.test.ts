import { describe, expect, it } from "vite-plus/test";
import * as Exit from "effect/Exit";
import * as Schema from "effect/Schema";

import {
  AssetCreateUrlInput,
  AssetCreateUrlResult,
  AttachmentCreateUploadUrlResult,
  SOURCE_CONTROL_MEDIA_ASSET,
} from "./assets.ts";
import { ThreadId } from "./baseSchemas.ts";
import { ORCHESTRATION_V2_WS_METHODS } from "./orchestrationV2.ts";
import { WS_METHODS, WsRpcGroup, WsSubscribeServerConfigRpc } from "./rpc.ts";

const decodeOldServerPayloadExit = Schema.decodeUnknownExit(Schema.Struct({}));
const decodeServerConfigSubscription = Schema.decodeUnknownSync(
  WsSubscribeServerConfigRpc.payloadSchema,
);

/**
 * The client always sends `environmentThemes`, including to servers built
 * before the field existed, whose payload schema was an empty struct. What
 * makes that safe is that such a schema accepts the request rather than
 * rejecting it -- an error here would take down the config subscription.
 */
describe("subscribeServerConfig payload compatibility", () => {
  it("is accepted by a server whose schema predates the field", () => {
    const decoded = decodeOldServerPayloadExit({ environmentThemes: true });
    expect(Exit.isSuccess(decoded)).toBe(true);
  });

  it("is carried by a server that declares it", () => {
    const decoded = decodeServerConfigSubscription({
      environmentThemes: true,
    });
    expect(decoded).toEqual({ environmentThemes: true });
  });

  it("stays optional, so a client that never sends it still subscribes", () => {
    const decoded = decodeServerConfigSubscription({});
    expect(decoded).toEqual({});
  });
});

const decodeAssetInput = Schema.decodeUnknownSync(AssetCreateUrlInput);
const decodeAssetResult = Schema.decodeSync(AssetCreateUrlResult);

describe("WebSocket RPC contracts", () => {
  it("only accepts asset and upload URLs on their own server routes", () => {
    const decodeAsset = Schema.decodeUnknownExit(AssetCreateUrlResult);
    const decodeUpload = Schema.decodeUnknownExit(AttachmentCreateUploadUrlResult);
    const expiresAt = 10_000;

    expect(
      Exit.isSuccess(
        decodeAsset({ relativeUrl: "/api/assets/token.sig/my%20file.png", expiresAt }),
      ),
    ).toBe(true);
    expect(
      Exit.isSuccess(
        decodeUpload({
          relativeUrl: "/api/attachments/upload/token.sig",
          expiresAt,
          attachmentId: "attachment",
        }),
      ),
    ).toBe(true);

    for (const relativeUrl of [
      "data:text/plain,hello",
      "file:///tmp/document",
      "https://other.example/document",
      "//other.example/document",
      "/api/assets/token/../../../other",
    ]) {
      expect(Exit.isFailure(decodeAsset({ relativeUrl, expiresAt }))).toBe(true);
      expect(
        Exit.isFailure(decodeUpload({ relativeUrl, expiresAt, attachmentId: "attachment" })),
      ).toBe(true);
    }
  });

  it("keeps edge spaces in asset paths and workspaces", () => {
    const threadId = ThreadId.make("thread-1");

    for (const resource of [
      { _tag: "workspace-file", threadId, path: " report.png" },
      { _tag: "media-file", threadId, path: "/tmp/project/report.png " },
      { _tag: "draft-workspace-file", cwd: "/tmp/project ", path: " dir /report.png" },
      { _tag: "project-favicon", cwd: "/tmp/project ", path: " icon.png" },
      { _tag: "native-app-icon", app: { _tag: "app-path", path: "/Applications/My.app " } },
      {
        _tag: SOURCE_CONTROL_MEDIA_ASSET,
        cwd: "/tmp/project ",
        url: "https://raw.githubusercontent.com/owner/repo/main/shot.png",
      },
    ]) {
      expect(decodeAssetInput({ resource }).resource).toEqual(resource);
    }

    expect(
      decodeAssetResult({
        relativeUrl: "/api/assets/token.sig/%20icon.png",
        expiresAt: 10_000,
        sourcePath: " icon.png",
      }).sourcePath,
    ).toBe(" icon.png");
  });

  it("rejects server-internal commands sent to dispatchCommand", () => {
    const dispatchCommand = WsRpcGroup.requests.get(ORCHESTRATION_V2_WS_METHODS.dispatchCommand);
    if (dispatchCommand === undefined) throw new Error("dispatchCommand is not registered");
    const decode = Schema.decodeUnknownExit(dispatchCommand.payloadSchema);

    expect(
      Exit.isFailure(
        decode({
          type: "checkpoint.rollback.fail",
          commandId: "forged-rollback-failure",
          threadId: "thread-1",
          requestId: "rollback-1",
          message: "Forged failure.",
        }),
      ),
    ).toBe(true);
    expect(
      Exit.isSuccess(
        decode({
          type: "checkpoint.rollback",
          commandId: "rollback-1",
          threadId: "thread-1",
          scopeId: "scope-1",
          checkpointId: "checkpoint-1",
        }),
      ),
    ).toBe(true);
  });

  it("lets the server pick a new worktree's folder", () => {
    const createWorktree = WsRpcGroup.requests.get(WS_METHODS.vcsCreateWorktree);
    if (createWorktree === undefined) throw new Error("vcs.createWorktree is not registered");
    const decode = Schema.decodeUnknownExit(createWorktree.payloadSchema);
    const request = { cwd: "/repo", refName: "main", newRefName: "feature/x" };

    expect(Exit.isSuccess(decode({ ...request, path: null }))).toBe(true);
    expect(Exit.isFailure(decode({ ...request, path: "/repo/.git/hooks" }))).toBe(true);
  });
});

describe("retired access inventory RPC", () => {
  it("does not register the legacy access subscription", () => {
    expect("subscribeAuthAccess" in WS_METHODS).toBe(false);
  });
});
