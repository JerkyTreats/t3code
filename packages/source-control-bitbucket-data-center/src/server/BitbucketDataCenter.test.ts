import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, expect, it } from "@effect/vitest";
import { DEFAULT_SERVER_SETTINGS } from "@t3tools/contracts/settings";
import { SourceControlProviderKind } from "@t3tools/contracts/sourceControl";
import * as FeatureFlags from "@t3tools/shared/FeatureFlags";
import * as SourceControlRateLimit from "@t3tools/source-control-core/server/SourceControlRateLimit";
import type { SourceControlDriverInstance } from "@t3tools/source-control-core/server/driver";
import * as TestSourceControlHost from "@t3tools/source-control-testing/TestSourceControlHost";
import * as Digest from "effect/crypto/Digest";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";

import { driver } from "./driver.ts";
import { withGitPrefixes } from "./gitPatchPrefixes.ts";

const BASE = "https://acme.test/bitbucket";
const REPOSITORY = {
  cwd: "/repo",
  host: "acme.test",
  repository: "WEB/shop",
  origin: { remoteName: "origin", remoteUrl: `${BASE}/scm/web/shop.git` },
};
const SHOP = "/rest/api/latest/projects/WEB/repos/shop";

interface Sent {
  readonly method: string;
  /** The path and query below the server URL. */
  readonly path: string;
  readonly origin: string;
  readonly authorization: string | undefined;
  readonly body: Record<string, unknown> | null;
}
type Reply = { readonly status?: number; readonly body?: unknown; readonly headers?: HeadersInit };

const withDriver = <A, E>(
  reply: (request: Sent) => Reply,
  use: (driver: SourceControlDriverInstance, sent: ReadonlyArray<Sent>) => Effect.Effect<A, E>,
  hostOptions: Omit<TestSourceControlHost.TestSourceControlHostOptions, "settings"> = {},
) => {
  const sent: Array<Sent> = [];
  const http = HttpClient.make((request) =>
    Effect.sync(() => {
      const url = new URL(request.url);
      const entry: Sent = {
        method: request.method,
        origin: url.origin,
        path: `${url.pathname.replace(/^\/bitbucket/u, "")}${url.search}`,
        authorization: request.headers.authorization,
        body:
          request.body._tag === "Uint8Array"
            ? JSON.parse(new TextDecoder().decode(request.body.body))
            : null,
      };
      sent.push(entry);
      const { status = 200, body, headers } = reply(entry);
      return HttpClientResponse.fromWeb(
        request,
        new Response(body === undefined ? null : JSON.stringify(body), {
          status,
          headers: { "x-ausername": "mo", ...headers },
        }),
      );
    }),
  );
  return driver.make.pipe(
    Effect.flatMap((instance) => use(instance, sent)),
    Effect.scoped,
    Effect.provide(
      Layer.mergeAll(
        TestSourceControlHost.layer({
          ...hostOptions,
          settings: {
            ...DEFAULT_SERVER_SETTINGS,
            sourceControlHosts: {
              "bitbucket-data-center": { serverUrl: `${BASE}/`, accessToken: "secret" },
            },
          },
        }),
        SourceControlRateLimit.layer,
        FeatureFlags.layerTest(),
        Digest.layerWebCrypto,
        NodeServices.layer,
        Layer.succeed(HttpClient.HttpClient, http),
      ).pipe(Layer.orDie),
    ),
  );
};

const user = (name: string) => ({ name, slug: name, displayName: name });
const shop = {
  id: 1,
  slug: "shop",
  name: "shop",
  project: { key: "WEB" },
  links: { clone: [{ name: "ssh", href: "ssh://git@ssh.acme.test:7999/web/shop.git" }] },
};
const pullRequest = (fields: Record<string, unknown> = {}) => ({
  id: 7,
  version: 3,
  title: "Checkout",
  state: "OPEN",
  draft: false,
  createdDate: 1,
  updatedDate: 2,
  fromRef: { id: "refs/heads/f", displayId: "f", latestCommit: "a".repeat(40), repository: shop },
  toRef: {
    id: "refs/heads/main",
    displayId: "main",
    latestCommit: "b".repeat(40),
    repository: shop,
  },
  author: { user: user("ada") },
  reviewers: [{ user: user("grace"), status: "APPROVED", approved: true }],
  links: { self: [{ href: `${BASE}/projects/WEB/repos/shop/pull-requests/7` }] },
  ...fields,
});
const problem = (exceptionName: string, fields: Record<string, unknown> = {}) => ({
  errors: [
    { message: "Refused.", exceptionName: `com.atlassian.bitbucket.${exceptionName}`, ...fields },
  ],
});

describe("Bitbucket Data Center driver", () => {
  it.effect("never sends the token past the configured server", () =>
    withDriver(
      () => ({ status: 302, headers: { location: "https://login.elsewhere.test/rest/api" } }),
      Effect.fnUntraced(function* ({ pullRequests }, sent) {
        const error = yield* Effect.flip(
          pullRequests!.getChangeRequest({ ...REPOSITORY, number: 7 }),
        );
        expect(error.detail).toContain("redirected");
        expect(sent.map(({ origin }) => origin)).toEqual(["https://acme.test"]);
        expect(sent[0]?.authorization).toBe("Bearer secret");

        // A project on another server is refused before anything is sent.
        const other = yield* Effect.flip(
          pullRequests!.comment({
            ...REPOSITORY,
            host: "bitbucket.other.test",
            number: 7,
            body: "x",
          }),
        );
        expect(other.reason).toBe("unauthenticated");
        expect(sent).toHaveLength(1);
      }),
    ),
  );

  it.effect("keys HTTP and SSH remotes by the web address and leaves other hosts alone", () =>
    withDriver(
      () => ({ body: { values: [shop], isLastPage: true } }),
      Effect.fnUntraced(function* ({ sourceControl, discovery }) {
        assert(discovery.type === "api");
        const identityOf = (remoteUrl: string) =>
          sourceControl.refineRepositoryIdentity!({
            identity: {
              canonicalKey: "as/written",
              locator: { source: "git-remote", remoteName: "origin", remoteUrl },
              rootPath: "/repo",
              provider: SourceControlProviderKind.make("unknown"),
            },
            resolveContext: ({ cwd, context }) =>
              discovery.refineUnknownRemote!({ cwd, context }).pipe(
                Effect.orDie,
                Effect.map((provider) => (provider ? { ...context, provider } : context)),
              ),
          });
        for (const remote of [
          "https://acme.test/bitbucket/scm/web/shop.git",
          "ssh://git@ssh.acme.test:7999/web/shop.git",
          "ssh://git@ssh.acme.test:7999/web%2Fshop.git",
          "git@ssh.acme.test:web/shop.git",
          "ssh://git@acme.test:7999/web/shop.git",
        ]) {
          expect(yield* identityOf(remote), remote).toMatchObject({
            provider: "bitbucket-data-center",
            canonicalKey: "acme.test/web/shop",
            displayName: "WEB/shop",
            webUrl: `${BASE}/projects/WEB/repos/shop`,
          });
        }
        for (const remote of [
          "https://acme.test/scm/web/shop.git",
          "ssh://git@ssh.acme.test:22/web/shop.git",
          "ssh://git@ssh.acme.test:22/web%2Fshop.git",
          "ssh://git@acme.test:2222/web/shop.git",
          "git@git.other.test:web/shop.git",
        ]) {
          expect((yield* identityOf(remote)).canonicalKey, remote).toBe("as/written");
        }
      }),
    ),
  );

  it.effect("keeps every reviewer when it edits the title", () =>
    withDriver(
      () => ({ body: pullRequest() }),
      Effect.fnUntraced(function* ({ pullRequests }, sent) {
        yield* pullRequests!.updateChangeRequest!({ ...REPOSITORY, number: 7, title: "New" });
        // Bitbucket removes the reviewers an update leaves out.
        expect(sent.at(-1)?.body).toEqual({
          version: 3,
          title: "New",
          reviewers: [{ user: { name: "grace" } }],
        });
      }),
    ),
  );

  it.effect("retries a merge the target branch outran, but not one with new commits", () =>
    Effect.gen(function* () {
      const merge = (moved: Record<string, unknown>) => {
        let version = 3;
        return withDriver(
          ({ method, body }) => {
            if (method === "GET")
              return { body: pullRequest({ version, ...(version > 3 ? moved : {}) }) };
            if (body?.version !== 3) return { body: pullRequest({ version: 5, state: "MERGED" }) };
            version = 4;
            return { status: 409, body: problem("pull.PullRequestOutOfDateException") };
          },
          ({ pullRequests }) =>
            pullRequests!.runAction({ ...REPOSITORY, number: 7, action: "merge" }),
        );
      };
      expect(yield* merge({})).toMatchObject({ state: "merged" });
      const pushed = { ...pullRequest().fromRef, latestCommit: "c".repeat(40) };
      const refused = yield* Effect.flip(merge({ fromRef: pushed }));
      expect(refused.detail).toContain("New commits");
    }),
  );

  it.effect("reads an unchanged pull request again with two requests", () =>
    withDriver(
      ({ path }) => {
        if (path.startsWith(`${SHOP}/pull-requests/7?`)) return { body: pullRequest() };
        if (path.includes("/diff-stats-summary/"))
          return { body: { filesChanged: 1, totalInsertions: 2, totalDeletions: 3 } };
        if (path.endsWith("/merge")) return { body: { conflicted: false, outcome: "CLEAN" } };
        if (path.endsWith("/settings/auto-merge")) return { status: 404 };
        if (path.includes("/settings/")) return { body: {} };
        return { body: { values: [], isLastPage: true } };
      },
      Effect.fnUntraced(function* ({ pullRequests }, sent) {
        const read = pullRequests!.getChangeRequest({ ...REPOSITORY, number: 7 });
        expect(yield* read).toMatchObject({
          additions: 2,
          deletions: 3,
          mergeability: "mergeable",
        });
        const first = sent.length;
        yield* read;
        expect(sent.length - first).toBe(2);
      }),
    ),
  );

  it.effect("tells a refused token, a missing permission and merge vetoes apart", () =>
    Effect.gen(function* () {
      const comment = (reply: Reply) =>
        withDriver(
          () => reply,
          ({ pullRequests }) =>
            Effect.flip(pullRequests!.comment({ ...REPOSITORY, number: 7, body: "x" })),
        );
      // Bitbucket answers 401 to both.
      const expired = problem("AuthenticationRequiredException");
      expect((yield* comment({ status: 401, body: expired })).reason).toBe("unauthenticated");
      const denied = problem("AuthorisationException");
      expect((yield* comment({ status: 401, body: denied })).reason).toBe("forbidden");
      const vetoes = [{ detailedMessage: "Needs 1 approval." }, { summaryMessage: "Open tasks" }];
      const vetoed = problem("pull.PullRequestMergeVetoedException", { vetoes });
      expect((yield* comment({ status: 409, body: vetoed })).detail).toBe(
        "Needs 1 approval. Open tasks",
      );
      const limited = yield* comment({ status: 429, headers: { "retry-after": "30" } });
      expect(limited).toMatchObject({ reason: "rate-limited", retryAt: 30_000 });
    }),
  );

  it.effect("enforces F06 exact-origin binding and blocks foreign branch deletion", () =>
    withDriver(
      ({ method, path }) => {
        if (method === "GET" && path.startsWith(`${SHOP}/pull-requests/9?`)) {
          return {
            body: pullRequest({
              id: 9,
              fromRef: {
                id: "refs/heads/fork-branch",
                displayId: "fork-branch",
                latestCommit: "a".repeat(40),
                repository: { ...shop, id: 2, project: { key: "FORK" }, slug: "shop-fork" },
              },
            }),
          };
        }
        return { body: { values: [], isLastPage: true } };
      },
      Effect.fnUntraced(function* ({ pullRequests, sourceControl }, sent) {
        // Missing or non-origin bindings fail before sending any request.
        const missingOrigin = yield* Effect.flip(
          pullRequests!.getChangeRequest({
            cwd: "/repo",
            host: "acme.test",
            repository: "WEB/shop",
            number: 7,
          }),
        );
        expect(missingOrigin.detail).toContain("Origin-only policy");

        const foreignOrigin = yield* Effect.flip(
          pullRequests!.comment({
            ...REPOSITORY,
            origin: { remoteName: "origin", remoteUrl: `${BASE}/scm/other/repo.git` },
            number: 7,
            body: "x",
          }),
        );
        expect(foreignOrigin.detail).toContain("Origin-only policy");
        expect(sent).toHaveLength(0);

        // Foreign PR URL in sourceControl.getChangeRequest is refused before any API call.
        const foreignUrl = yield* Effect.flip(
          sourceControl.getChangeRequest({
            cwd: "/repo",
            context: {
              provider: {
                kind: SourceControlProviderKind.make("bitbucket-data-center"),
                name: "Bitbucket Data Center",
                baseUrl: BASE,
              },
              remoteName: "origin",
              remoteUrl: `${BASE}/scm/web/shop.git`,
            },
            reference: `${BASE}/projects/OTHER/repos/other/pull-requests/1`,
          }),
        );
        expect(foreignUrl.detail).toContain("Origin-only policy");
        expect(sent).toHaveLength(0);

        // Cross-repository delete-branch is refused before sending DELETE.
        const crossRepoDelete = yield* Effect.flip(
          pullRequests!.runAction({ ...REPOSITORY, number: 9, action: "delete-branch" }),
        );
        expect(crossRepoDelete.reason).toBe("forbidden");
        expect(crossRepoDelete.detail).toContain("another repository");
        expect(sent.filter((request) => request.method === "DELETE")).toHaveLength(0);
      }),
    ),
  );

  it.effect(
    "disables update-branch for foreign heads and refuses rebase with zero rebase HTTP requests",
    () => {
      const foreignRepo = { ...shop, id: 2, project: { key: "FORK" }, slug: "shop-fork" };
      const foreignPr = () =>
        pullRequest({
          id: 9,
          fromRef: {
            id: "refs/heads/fork-branch",
            displayId: "fork-branch",
            latestCommit: "a".repeat(40),
            repository: foreignRepo,
          },
        });
      return withDriver(
        ({ method, path }) => {
          if (method === "GET" && path.startsWith(`${SHOP}/pull-requests/9?`)) {
            return { body: foreignPr() };
          }
          // Even when permission lookup fails (would previously default to writable), foreign head
          // must never enable update-branch.
          if (path.startsWith("/rest/api/latest/repos?")) {
            return { status: 500 };
          }
          return { body: { values: [], isLastPage: true } };
        },
        Effect.fnUntraced(function* ({ pullRequests }, sent) {
          const permissions = yield* pullRequests!.getViewerPermissions({
            ...REPOSITORY,
            number: 9,
          });
          expect(permissions.actions).not.toContain("update-branch");
          expect(permissions.actions).not.toContain("delete-branch");
          expect(permissions.updateMethods).toBeUndefined();

          const error = yield* Effect.flip(
            pullRequests!.runAction({ ...REPOSITORY, number: 9, action: "update-branch" }),
          );
          expect(error.reason).toBe("forbidden");
          expect(error.detail).toContain("another repository");
          expect(sent.filter((request) => request.path.includes("/rebase"))).toHaveLength(0);
        }),
      );
    },
  );

  it.effect("revalidates origin head inside withVersion on update-branch retries", () => {
    let reads = 0;
    const foreignRepo = { ...shop, id: 2, project: { key: "FORK" }, slug: "shop-fork" };
    return withDriver(
      ({ method, path }) => {
        if (method === "GET" && path.startsWith(`${SHOP}/pull-requests/7?`)) {
          reads += 1;
          return {
            body:
              reads === 1
                ? pullRequest({ version: 3 })
                : pullRequest({
                    version: 4,
                    fromRef: {
                      id: "refs/heads/f",
                      displayId: "f",
                      latestCommit: "a".repeat(40),
                      repository: foreignRepo,
                    },
                  }),
          };
        }
        if (method === "POST" && path.endsWith("/rebase")) {
          return { status: 409, body: problem("pull.PullRequestOutOfDateException") };
        }
        return { body: { values: [], isLastPage: true } };
      },
      Effect.fnUntraced(function* ({ pullRequests }, sent) {
        const error = yield* Effect.flip(
          pullRequests!.runAction({ ...REPOSITORY, number: 7, action: "update-branch" }),
        );
        expect(error.reason).toBe("forbidden");
        expect(sent.filter((request) => request.path.endsWith("/rebase"))).toHaveLength(1);
      }),
    );
  });

  it.effect(
    "checks out cross-repository PRs via literal origin refs/pull-requests/<n>/from without foreign remotes",
    () => {
      const foreignRepo = {
        ...shop,
        id: 2,
        project: { key: "FORK" },
        slug: "shop-fork",
        links: {
          clone: [
            { name: "http", href: `${BASE}/scm/fork/shop-fork.git` },
            { name: "ssh", href: "ssh://git@ssh.acme.test:7999/fork/shop-fork.git" },
          ],
        },
      };
      const executed: Array<ReadonlyArray<string>> = [];
      const createdBranches: Array<{ readonly branch: string; readonly startPoint: string }> = [];
      const switched: Array<string> = [];
      let ensureRemoteCalls = 0;
      let setBranchUpstreamCalls = 0;

      return withDriver(
        ({ method, path }) => {
          if (method === "GET" && path === `${SHOP}/pull-requests/9`) {
            return {
              body: pullRequest({
                id: 9,
                fromRef: {
                  id: "refs/heads/fork-branch",
                  displayId: "fork-branch",
                  latestCommit: "a".repeat(40),
                  repository: foreignRepo,
                },
              }),
            };
          }
          return { body: { values: [], isLastPage: true } };
        },
        Effect.fnUntraced(function* ({ sourceControl }) {
          yield* sourceControl.checkoutChangeRequest({
            cwd: "/repo",
            context: {
              provider: {
                kind: SourceControlProviderKind.make("bitbucket-data-center"),
                name: "Bitbucket Data Center",
                baseUrl: BASE,
              },
              remoteName: "origin",
              remoteUrl: `${BASE}/scm/web/shop.git`,
            },
            reference: "9",
          });

          expect(executed).toHaveLength(2);
          const fetchArgs = executed[0]!;
          expect(fetchArgs.slice(0, 6)).toEqual([
            "fetch",
            "--quiet",
            "--no-tags",
            "--no-write-fetch-head",
            "--",
            "origin",
          ]);
          const refspec = fetchArgs[6]!;
          expect(refspec).toMatch(/^\+refs\/pull-requests\/9\/from:refs\/t3\/fetch-ref\/[^/\s]+$/);
          const privateRef = refspec.split(":")[1]!;
          expect(createdBranches).toEqual([
            { branch: "t3code/pr-9/fork-branch", startPoint: privateRef },
          ]);
          expect(switched).toEqual(["t3code/pr-9/fork-branch"]);
          expect(executed[1]).toEqual(["update-ref", "-d", privateRef]);
          expect(ensureRemoteCalls).toBe(0);
          expect(setBranchUpstreamCalls).toBe(0);

          // Non-origin context is refused before any git checkout call runs.
          const nonOriginError = yield* Effect.flip(
            sourceControl.checkoutChangeRequest({
              cwd: "/repo",
              context: {
                provider: {
                  kind: SourceControlProviderKind.make("bitbucket-data-center"),
                  name: "Bitbucket Data Center",
                  baseUrl: BASE,
                },
                remoteName: "upstream",
                remoteUrl: `${BASE}/scm/web/shop.git`,
              },
              reference: "9",
            }),
          );
          expect(nonOriginError.detail).toContain("Origin-only policy");
          expect(ensureRemoteCalls).toBe(0);
          expect(setBranchUpstreamCalls).toBe(0);
        }),
        {
          git: {
            listLocalBranchNames: () => Effect.succeed(["main"]),
            execute: (input) =>
              Effect.sync(() => {
                executed.push(input.args);
                return TestSourceControlHost.processOutput("");
              }),
            createBranch: (input) =>
              Effect.sync(() => {
                createdBranches.push({ branch: input.branch, startPoint: input.startPoint });
              }),
            switchRef: (input) =>
              Effect.sync(() => {
                switched.push(input.refName);
                return { refName: input.refName };
              }),
            ensureRemote: () =>
              Effect.sync(() => {
                ensureRemoteCalls += 1;
                return "fork";
              }),
            setBranchUpstream: () =>
              Effect.sync(() => {
                setBranchUpstreamCalls += 1;
              }),
          },
        },
      );
    },
  );

  it.effect("refuses unverified explicit SSH ports when endpoint discovery fails", () =>
    withDriver(
      () => ({ status: 500 }),
      Effect.fnUntraced(function* ({ discovery }) {
        assert(discovery.type === "api");
        const recognize = (remoteUrl: string) =>
          discovery.refineUnknownRemote!({
            cwd: "/repo",
            context: {
              provider: {
                kind: SourceControlProviderKind.make("unknown"),
                name: "acme.test",
                baseUrl: "https://acme.test",
              },
              remoteName: "origin",
              remoteUrl,
            },
          });

        // Explicit SSH port on the web host must fail closed when SSH endpoint discovery fails.
        expect(yield* recognize("ssh://git@acme.test:2222/web/shop.git")).toBeNull();
        expect(yield* recognize("ssh://git@acme.test:7999/web/shop.git")).toBeNull();
        expect(yield* recognize("ssh://git@ssh.acme.test:7999/web/shop.git")).toBeNull();
      }),
    ),
  );

  it.effect(
    "marks same-id cross-repository summaries as cross-repository and fails closed on permission errors",
    () => {
      const sameIdDifferentNameRepo = {
        ...shop,
        id: 1,
        project: { key: "FORK" },
        slug: "shop-fork",
      };
      return withDriver(
        ({ method, path }) => {
          if (method === "GET" && path.startsWith(`${SHOP}/pull-requests/12`)) {
            return {
              body: pullRequest({
                id: 12,
                fromRef: {
                  id: "refs/heads/fork-branch",
                  displayId: "fork-branch",
                  latestCommit: "a".repeat(40),
                  repository: sameIdDifferentNameRepo,
                },
              }),
            };
          }
          if (method === "GET" && path.startsWith(`${SHOP}/pull-requests/7?`)) {
            return { body: pullRequest() };
          }
          if (path.startsWith("/rest/api/latest/repos?")) {
            return { status: 500 };
          }
          return { body: { values: [], isLastPage: true } };
        },
        Effect.fnUntraced(function* ({ sourceControl, pullRequests }) {
          const summary = yield* sourceControl.getChangeRequest({
            cwd: "/repo",
            context: {
              provider: {
                kind: SourceControlProviderKind.make("bitbucket-data-center"),
                name: "Bitbucket Data Center",
                baseUrl: BASE,
              },
              remoteName: "origin",
              remoteUrl: `${BASE}/scm/web/shop.git`,
            },
            reference: "12",
          });
          expect(summary.isCrossRepository).toBe(true);

          // Same-origin PR fails closed when permission lookup fails instead of defaulting writable.
          const permissions = yield* pullRequests!.getViewerPermissions({
            ...REPOSITORY,
            number: 7,
          });
          expect(permissions.actions).not.toContain("update-branch");
          expect(permissions.actions).not.toContain("delete-branch");
          expect(permissions.updateMethods).toBeUndefined();
        }),
      );
    },
  );

  it.effect(
    "preserves configured web baseUrl when refining bitbucket-labeled SSH hosts and blocks cross-repo redirects on mixed-case mounts",
    () => {
      const mixedBase = "https://acme.test:8443/Bitbucket";
      const mixedShop = {
        ...shop,
        links: {
          clone: [{ name: "ssh", href: "ssh://git@ssh.bitbucket.acme.test:7999/web/shop.git" }],
        },
      };
      const sent: Array<Sent> = [];
      const http = HttpClient.make((request) =>
        Effect.sync(() => {
          const url = new URL(request.url);
          const entry: Sent = {
            method: request.method,
            origin: url.origin,
            path: `${url.pathname}${url.search}`,
            authorization: request.headers.authorization,
            body:
              request.body._tag === "Uint8Array"
                ? JSON.parse(new TextDecoder().decode(request.body.body))
                : null,
          };
          sent.push(entry);
          if (url.pathname === "/Bitbucket/rest/api/latest/application-properties") {
            return HttpClientResponse.fromWeb(
              request,
              new Response(JSON.stringify({ version: "9.0.0" }), {
                status: 200,
                headers: { "x-ausername": "mo" },
              }),
            );
          }
          if (url.pathname === "/Bitbucket/rest/api/latest/repos") {
            return HttpClientResponse.fromWeb(
              request,
              new Response(JSON.stringify({ values: [mixedShop], isLastPage: true }), {
                status: 200,
                headers: { "x-ausername": "mo" },
              }),
            );
          }
          if (
            url.pathname === "/Bitbucket/rest/api/latest/projects/WEB/repos/shop/pull-requests/7"
          ) {
            return HttpClientResponse.fromWeb(
              request,
              new Response(null, {
                status: 302,
                headers: {
                  location: `${mixedBase}/rest/api/latest/projects/OTHER/repos/other/pull-requests/7`,
                },
              }),
            );
          }
          return HttpClientResponse.fromWeb(request, new Response(null, { status: 404 }));
        }),
      );
      return driver.make.pipe(
        Effect.flatMap(
          Effect.fnUntraced(function* ({ sourceControl, pullRequests, discovery }) {
            assert(discovery.type === "api");
            // Discovery auth host and publishHost preserve the configured port and case-sensitive mount.
            const auth = yield* discovery.probeAuth;
            expect(auth.status).toBe("authenticated");
            expect(auth.host).toEqual(Option.some("acme.test:8443/Bitbucket"));
            expect(yield* sourceControl.publishHost!({ cwd: "/repo" })).toBe(
              "acme.test:8443/Bitbucket",
            );
            expect(yield* sourceControl.verifiedSshAuthority!()).toBe(
              "ssh.bitbucket.acme.test:7999",
            );

            // Even if resolveContext guessed `https://ssh.bitbucket.acme.test` from the hostname,
            // refineRepositoryIdentity must use the configured server baseUrl (mount + port + web host).
            const refined = yield* sourceControl.refineRepositoryIdentity!({
              identity: {
                canonicalKey: "ssh.bitbucket.acme.test/web/shop",
                locator: {
                  source: "git-remote",
                  remoteName: "origin",
                  remoteUrl: "ssh://git@ssh.bitbucket.acme.test:7999/web/shop.git",
                },
                rootPath: "/repo",
                provider: SourceControlProviderKind.make("bitbucket-data-center"),
              },
              resolveContext: ({ context }) =>
                Effect.succeed({
                  ...context,
                  provider: {
                    kind: SourceControlProviderKind.make("bitbucket-data-center"),
                    name: "Bitbucket Data Center",
                    baseUrl: "https://ssh.bitbucket.acme.test",
                  },
                }),
            });
            expect(refined).toMatchObject({
              provider: "bitbucket-data-center",
              canonicalKey: "acme.test/web/shop",
              webUrl: `${mixedBase}/projects/WEB/repos/shop`,
            });

            // Cross-repository redirect on mixed-case mount `/Bitbucket` must NOT be followed.
            const redirectError = yield* Effect.flip(
              pullRequests!.getChangeRequest({
                cwd: "/repo",
                host: "acme.test:8443",
                repository: "WEB/shop",
                origin: {
                  remoteName: "origin",
                  remoteUrl: `${mixedBase}/scm/web/shop.git`,
                },
                number: 7,
              }),
            );
            expect(redirectError.detail).toContain("redirected");
            expect(sent.some((req) => req.path.includes("/projects/OTHER/"))).toBe(false);

            // createRepository refuses mismatched mount case BEFORE sending any POST.
            const postCountBefore = sent.filter((req) => req.method === "POST").length;
            const createError = yield* Effect.flip(
              sourceControl.createRepository({
                cwd: "/repo",
                providerBaseUrl: "https://acme.test:8443/bitbucket",
                repository: "WEB/shop",
                visibility: "private",
              }),
            );
            expect(createError.detail).toContain("configured Bitbucket Data Center server");
            expect(sent.filter((req) => req.method === "POST").length).toBe(postCountBefore);
          }),
        ),
        Effect.scoped,
        Effect.provide(
          Layer.mergeAll(
            TestSourceControlHost.layer({
              settings: {
                ...DEFAULT_SERVER_SETTINGS,
                sourceControlHosts: {
                  "bitbucket-data-center": { serverUrl: `${mixedBase}/`, accessToken: "secret" },
                },
              },
            }),
            SourceControlRateLimit.layer,
            FeatureFlags.layerTest(),
            Digest.layerWebCrypto,
            NodeServices.layer,
            Layer.succeed(HttpClient.HttpClient, http),
          ).pipe(Layer.orDie),
        ),
      );
    },
  );
});

it("rewrites Bitbucket's patch prefixes in headers only", () => {
  const patch = [
    "diff --git src://a.md dst://b.md",
    "--- src://a.md",
    "+++ dst://b.md",
    "@@ -1,2 +1 @@",
    " kept",
    "--- src://quoted in a removed line",
    'diff --git "src://\\303\\244" "dst://\\303\\244"',
  ].join("\n");
  expect(withGitPrefixes(patch).split("\n")).toEqual([
    "diff --git a/a.md b/b.md",
    "--- a/a.md",
    "+++ b/b.md",
    "@@ -1,2 +1 @@",
    " kept",
    "--- src://quoted in a removed line",
    'diff --git "a/\\303\\244" "b/\\303\\244"',
  ]);
});
