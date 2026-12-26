import * as NodeHttpClient from "@effect/platform-node/NodeHttpClient";
import * as SourceControlHost from "@t3tools/source-control-core/server/SourceControlHost";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";

import { GH_PROCESS_CONCURRENCY } from "./GitHubCredentials.ts";

const REPOSITORY_PATH = /^((?:\/api\/v3)?\/repos\/[^/]+\/[^/]+)(?:\/|$)/iu;

/**
 * Fork F06: whether the socket client may follow a redirect. It stays on the original host and
 * port, never re-sends a write, and a repository request stays inside that repository, so the
 * request's credential never reaches a repository or host its exact-origin check did not admit.
 */
export function isFollowableRedirect(from: URL, to: URL, method: string) {
  if (to.origin !== from.origin) return false;
  if (method !== "GET" && method !== "HEAD") return false;
  const repository = REPOSITORY_PATH.exec(from.pathname)?.[1];
  if (repository === undefined) return true;
  const target = REPOSITORY_PATH.exec(to.pathname)?.[1];
  return target !== undefined && target.toLowerCase() === repository.toLowerCase();
}

export const layer = Layer.effect(
  HttpClient.HttpClient,
  Effect.gen(function* () {
    const fallback = yield* HttpClient.HttpClient;
    const host = yield* SourceControlHost.SourceControlHost;
    const cwd = yield* HostProcess.WorkingDirectory;
    const socketPath = yield* host.process
      .run({
        operation: "GitHubHttpClient.config",
        command: "gh",
        args: ["config", "get", "http_unix_socket"],
        cwd,
        env: { GH_DEBUG: "", GH_PROMPT_DISABLED: "1" },
        timeoutMs: 10_000,
        concurrency: GH_PROCESS_CONCURRENCY,
      })
      .pipe(
        Effect.map((output) => output.stdout.trim()),
        Effect.orElseSucceed(() => ""),
      );
    if (socketPath === "") return fallback;

    const agent = yield* NodeHttpClient.makeAgent({ socketPath, keepAlive: false });
    const client = yield* NodeHttpClient.makeNodeHttp.pipe(
      Effect.provideService(NodeHttpClient.HttpAgent, agent),
    );
    return HttpClient.make((initialRequest, initialUrl) =>
      Effect.gen(function* () {
        let request = initialRequest;
        let originalUrl = initialUrl;
        for (let redirects = 0; ; redirects++) {
          const url = new URL(originalUrl);
          // gh sends plain HTTP over the socket while preserving the API authority.
          url.protocol = "http:";
          const response = yield* client.execute(
            request.pipe(
              HttpClientRequest.setUrl(url),
              HttpClientRequest.setHeader("host", originalUrl.host),
            ),
          );
          const location = response.headers.location;
          if (
            ![301, 302, 303, 307, 308].includes(response.status) ||
            !location ||
            redirects >= 10
          ) {
            return response;
          }
          const destination = new URL(location, originalUrl);
          // Fork F06: a redirect is followed only where the original request was authorized.
          if (!isFollowableRedirect(originalUrl, destination, request.method)) return response;
          yield* Effect.scoped(Effect.asVoid(Stream.toPull(response.stream)));
          request = HttpClientRequest.setUrl(request, destination);
          originalUrl = destination;
        }
      }),
    );
  }).pipe(
    // Resolve the gh CLI socket concurrently with server boot; only GitHub requests await it.
    Effect.forkScoped,
    Effect.map((configuredClient) =>
      HttpClient.makeWith(
        (request: Effect.Effect<HttpClientRequest.HttpClientRequest>) =>
          Effect.flatMap(Fiber.join(configuredClient), (client) =>
            Effect.flatMap(request, client.execute),
          ),
        Effect.succeed,
      ),
    ),
  ),
);
