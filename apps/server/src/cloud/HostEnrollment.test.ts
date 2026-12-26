import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { RelayHostRequestStatus } from "@t3tools/contracts/relay";
import { decodeRelayJwt, RELAY_HOST_REQUEST_TYP, verifyRelayJwt } from "@t3tools/shared/relayJwt";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientResponse from "effect/http/HttpClientResponse";

import * as ServerConfig from "../config.ts";
import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import * as ServerEnvironment from "../environment/ServerEnvironment.ts";
import { CLOUD_LINKED_USER_ID } from "./config.ts";
import * as EnvironmentKeys from "./environmentKeys.ts";
import * as HostEnrollment from "./HostEnrollment.ts";

const RELAY = "https://relay.example.test";
const ENVIRONMENT_ID = "env-host-test" as EnvironmentId;
const REQUEST_ID = "hr_AAAAAAAAAAAAAAAAAAAAAA";

/** A relay that verifies each proof against the key in it and hands out a challenge while approved. */
function makeFakeRelay() {
  const state = {
    status: "pending" as RelayHostRequestStatus,
    requestId: REQUEST_ID,
    requests: 0,
    polls: [] as Array<string>,
    pollError: null as null | { readonly status: number; readonly body: unknown },
  };
  const client = HttpClient.make((request) =>
    Effect.gen(function* () {
      state.requests += 1;
      const body = request.body._tag === "Uint8Array" ? request.body.body : new Uint8Array();
      const { proof } = JSON.parse(new TextDecoder().decode(body)) as { proof: string };
      const claims = (yield* decodeRelayJwt(proof)) as Record<string, unknown>;
      yield* verifyRelayJwt(Schema.Unknown, {
        publicKey: String(claims.environmentPublicKey),
        token: proof,
        typ: RELAY_HOST_REQUEST_TYP,
        issuer: `t3-env:${ENVIRONMENT_ID}`,
        audience: RELAY,
      });
      if (claims.action === "poll") {
        state.polls.push(String(claims.requestId));
        if (state.pollError !== null) {
          return HttpClientResponse.fromWeb(
            request,
            new Response(JSON.stringify(state.pollError.body), {
              status: state.pollError.status,
              headers: { "content-type": "application/json" },
            }),
          );
        }
      }
      const view = {
        requestId: state.requestId,
        status: state.status,
        expiresAt: "2026-12-12T00:00:00.000Z",
        challenge: state.status === "approved" ? "challenge-1" : null,
      };
      return HttpClientResponse.fromWeb(request, new Response(JSON.stringify(view)));
    }).pipe(Effect.orDie, Effect.provide(NodeCrypto.layer)),
  );
  return { state, layer: Layer.succeed(HttpClient.HttpClient, client) };
}

function makeLayer(relay: ReturnType<typeof makeFakeRelay>) {
  const secrets = ServerSecretStore.layer.pipe(
    Layer.provide(ServerConfig.layerTest(process.cwd(), { prefix: "t3-host-enrollment-test-" })),
  );
  return Layer.mergeAll(
    EnvironmentKeys.layer.pipe(Layer.provideMerge(secrets)),
    relay.layer,
    Layer.succeed(ServerEnvironment.ServerEnvironmentIdentity, {
      getEnvironmentId: Effect.succeed(ENVIRONMENT_ID),
    }),
  ).pipe(Layer.provideMerge(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)));
}

const create = HostEnrollment.createHostRequest({
  relayUrl: RELAY,
  address: "theo@example.com",
  reported: { hostName: "build-box", platform: "linux", arch: "x64", version: "1.0.0" },
});

it.effect("links once after a delayed approval using only the saved record", () => {
  const relay = makeFakeRelay();
  const challenges: Array<string> = [];
  // Like the server's link: install under `activateHostRequest`, which spends the approval.
  const link = (record: HostEnrollment.LocalHostRequest, challenge: string) =>
    HostEnrollment.activateHostRequest(
      record.requestId,
      Effect.sync(() => {
        challenges.push(challenge);
        relay.state.status = "linked";
      }),
    );
  return Effect.gen(function* () {
    const record = yield* create;
    assert.strictEqual(record.status, "pending");
    assert.strictEqual(record.maskedAddress, "t***@example.com");

    assert.strictEqual(yield* HostEnrollment.stepHostEnrollment(link), REQUEST_ID);
    assert.deepEqual(challenges, []);

    relay.state.status = "approved";
    assert.isNull(yield* HostEnrollment.stepHostEnrollment(link));
    assert.deepEqual(challenges, ["challenge-1"]);
    assert.strictEqual((yield* HostEnrollment.readLocalHostRequest)?.status, "linked");

    // Enrollment is over: no more relay calls and no second link.
    const before = relay.state.requests;
    assert.isNull(yield* HostEnrollment.stepHostEnrollment(link));
    assert.strictEqual(relay.state.requests, before);
    assert.deepEqual(challenges, ["challenge-1"]);
  }).pipe(Effect.provide(makeLayer(relay)));
});

it.effect("needs a fresh request when the approval was spent without a local link", () => {
  const relay = makeFakeRelay();
  const never = () => Effect.die("must not link");
  return Effect.gen(function* () {
    yield* create;
    relay.state.status = "linked";
    assert.isNull(yield* HostEnrollment.stepHostEnrollment(never));
    const failed = yield* HostEnrollment.readLocalHostRequest;
    assert.strictEqual(failed?.status, "failed");
    assert.include(failed?.lastError ?? "", "t3 connect --for");

    // A link made another way withdraws a still-open request instead of linking twice.
    relay.state.status = "pending";
    yield* create;
    const secrets = yield* ServerSecretStore.ServerSecretStore;
    yield* secrets.set(CLOUD_LINKED_USER_ID, new TextEncoder().encode("user_other"));
    relay.state.status = "approved";
    assert.isNull(yield* HostEnrollment.stepHostEnrollment(never));
    assert.strictEqual((yield* HostEnrollment.readLocalHostRequest)?.status, "cancelled");
  }).pipe(Effect.provide(makeLayer(relay)));
});

it.effect("stops polling on terminal refusals and keeps polling on transient refusals", () => {
  const relay = makeFakeRelay();
  const never = () => Effect.die("must not link");
  return Effect.gen(function* () {
    yield* create;
    relay.state.pollError = {
      status: 404,
      body: {
        _tag: "RelayHostRequestNotFoundError",
        code: "host_request_not_found",
        traceId: "trace-1",
      },
    };
    assert.isNull(yield* HostEnrollment.stepHostEnrollment(never));
    const expired = yield* HostEnrollment.readLocalHostRequest;
    assert.strictEqual(expired?.status, "expired");
    assert.include(expired?.lastError ?? "", "t3 connect --for");

    relay.state.pollError = null;
    yield* create;
    relay.state.pollError = {
      status: 429,
      body: {
        _tag: "RelayHostRequestRateLimitedError",
        code: "host_request_rate_limited",
        traceId: "trace-2",
      },
    };
    assert.strictEqual(yield* HostEnrollment.stepHostEnrollment(never), REQUEST_ID);
    assert.strictEqual((yield* HostEnrollment.readLocalHostRequest)?.status, "pending");
  }).pipe(Effect.provide(makeLayer(relay)));
});
