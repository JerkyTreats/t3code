import { SourceControlProviderKind } from "@t3tools/contracts/sourceControl";
import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import {
  originCloneRetryUrl,
  publicationRepositoryTarget,
  preflightPublication,
  validateProviderEndpoint,
  validateRepositoryCloneUrls,
  verifyExistingOriginMatchesValidatedCloneUrls,
} from "./originRepositoryPublicationPolicy.ts";
import type * as GitVcsDriver from "../vcs/GitVcsDriver.ts";

const endpoint = "https://git.example.test:8443";
const origin = `${endpoint}/acme/web.git`;
const target = publicationRepositoryTarget({
  provider: SourceControlProviderKind.make("github"),
  providerBaseUrl: endpoint,
  repository: "acme/web",
})!;
const result = (stdout: string) => ({
  stdout,
  stderr: "",
  exitCode: ChildProcessSpawner.ExitCode(0),
  stdoutTruncated: false,
  stderrTruncated: false,
  stdoutInvalidUtf8: false,
  stderrInvalidUtf8: false,
});

it.effect.each([
  "requested-remote",
  "matching-remote",
  "push-urls",
  "push-redirect",
  "fetch-rewrite",
] as const)("replacement publication host refuses %s before any external call", (scenario) =>
  Effect.gen(function* () {
    const input = {
      cwd: "/replacement",
      provider: SourceControlProviderKind.make("github"),
      remoteName: scenario === "requested-remote" ? "upstream" : "origin",
    };
    const hasOrigin = scenario === "push-urls" || scenario === "fetch-rewrite";
    const git: Pick<GitVcsDriver.GitVcsDriver["Service"], "execute" | "readConfigValue"> = {
      readConfigValue: (_cwd, key) =>
        Effect.succeed(
          key === "remote.origin.url" && hasOrigin
            ? origin
            : key === "remote.pushDefault" && scenario === "push-redirect"
              ? "upstream"
              : null,
        ),
      execute: ({ args }) =>
        Effect.succeed(
          result(
            args.includes("--show-current")
              ? "main"
              : args.includes("--push")
                ? `${origin}\nhttps://git.example.test:9443/acme/web.git`
                : args.includes("get-url")
                  ? scenario === "fetch-rewrite"
                    ? "https://other.example.test/acme/web.git"
                    : origin
                  : args.includes("-v")
                    ? `upstream ${origin} (fetch)`
                    : "",
          ),
        ),
    };
    let externalCalls = 0;
    yield* preflightPublication(git, input, target).pipe(
      Effect.tap(() =>
        Effect.sync(() => {
          externalCalls += 1;
        }),
      ),
      Effect.flip,
    );
    assert.equal(externalCalls, 0);
  }),
);

it.effect("replacement publication host validates both returned clone transports", () =>
  Effect.gen(function* () {
    const urls = {
      nameWithOwner: "acme/web",
      url: origin,
      sshUrl: "ssh://git@git.example.test:8443/acme/web.git",
    };
    assert.deepStrictEqual(
      yield* validateRepositoryCloneUrls({
        operation: "lookupRepository",
        provider: SourceControlProviderKind.make("github"),
        requestedTarget: target,
        urls,
      }),
      urls,
    );
    const error = yield* validateRepositoryCloneUrls({
      operation: "publishRepository",
      provider: SourceControlProviderKind.make("github"),
      requestedTarget: target,
      urls: { ...urls, sshUrl: "ssh://git@git.example.test:9443/acme/web.git" },
    }).pipe(Effect.flip);
    assert.include(error.detail, "do not match");
  }),
);

it("admits an HTTPS clone retry only on the original and validated repository target", () => {
  const github = SourceControlProviderKind.make("github");
  const ssh = "git@github.com:octocat/t3code.git";
  const https = "https://github.com/octocat/t3code";
  assert.strictEqual(
    originCloneRetryUrl({
      provider: github,
      cloneUrl: ssh,
      retryUrl: https,
      validatedHttpsUrl: null,
    }),
    https,
  );
  assert.strictEqual(
    originCloneRetryUrl({
      provider: github,
      cloneUrl: ssh,
      retryUrl: https,
      validatedHttpsUrl: https,
    }),
    https,
  );
  for (const [retryUrl, validatedHttpsUrl] of [
    ["https://github.com/other/t3code", null],
    ["https://github.example.test/octocat/t3code", null],
    ["https://github.example.test:8443/octocat/t3code", null],
    [https, "https://github.example.test/octocat/t3code"],
    [null, null],
  ] as const) {
    assert.strictEqual(
      originCloneRetryUrl({ provider: github, cloneUrl: ssh, retryUrl, validatedHttpsUrl }),
      null,
    );
  }
  assert.strictEqual(
    originCloneRetryUrl({
      provider: SourceControlProviderKind.make("azure-devops"),
      cloneUrl: "git@ssh.dev.azure.com:v3/org/project/repo",
      retryUrl: "https://ssh.dev.azure.com/v3/org/project/repo",
      validatedHttpsUrl: null,
    }),
    null,
  );
});

it.effect(
  "validates Bitbucket Data Center HTTP /scm/ mounts and verified SSH endpoints for publication",
  () =>
    Effect.gen(function* () {
      const bitbucketDc = SourceControlProviderKind.make("bitbucket-data-center");
      const requestedTarget = publicationRepositoryTarget({
        provider: bitbucketDc,
        providerBaseUrl: "https://acme.test:8443/Bitbucket",
        repository: "WEB/shop",
      });
      assert.isNotNull(requestedTarget);
      const validUrls = {
        nameWithOwner: "WEB/shop",
        url: "https://acme.test:8443/Bitbucket/scm/web/shop.git",
        sshUrl: "ssh://git@ssh.acme.test:7999/web/shop.git",
      };
      assert.deepStrictEqual(
        yield* validateRepositoryCloneUrls({
          operation: "publishRepository",
          provider: bitbucketDc,
          requestedTarget: requestedTarget!,
          urls: validUrls,
          verifiedSshAuthority: "ssh.acme.test:7999",
        }),
        validUrls,
      );

      // Without a verified SSH authority, separate SSH hosts and explicit SSH ports fail closed.
      const unverifiedSsh = yield* validateRepositoryCloneUrls({
        operation: "publishRepository",
        provider: bitbucketDc,
        requestedTarget: requestedTarget!,
        urls: validUrls,
      }).pipe(Effect.flip);
      assert.include(unverifiedSsh.detail, "do not match");

      for (const badUrls of [
        { ...validUrls, url: "https://acme.test:8443/bitbucket/scm/web/shop.git" },
        { ...validUrls, url: "https://acme.test:9443/Bitbucket/scm/web/shop.git" },
        { ...validUrls, url: "https://acme.test:8443/Bitbucket/scm/web/other.git" },
        { ...validUrls, sshUrl: "ssh://git@other.acme.test:2222/web/shop.git" },
        { ...validUrls, sshUrl: "ssh://git@ssh.acme.test:2222/web/shop.git" },
        { ...validUrls, sshUrl: "ssh://git@evil.test:7999/web/shop.git" },
      ]) {
        const error = yield* validateRepositoryCloneUrls({
          operation: "publishRepository",
          provider: bitbucketDc,
          requestedTarget: requestedTarget!,
          urls: badUrls,
          verifiedSshAuthority: "ssh.acme.test:7999",
        }).pipe(Effect.flip);
        assert.include(error.detail, "do not match");
      }

      // Existing origin must match one of the validated clone endpoints before pushing.
      yield* verifyExistingOriginMatchesValidatedCloneUrls({
        provider: bitbucketDc,
        existingOriginUrl: "ssh://git@ssh.acme.test:7999/web/shop.git",
        urls: validUrls,
      });
      yield* verifyExistingOriginMatchesValidatedCloneUrls({
        provider: bitbucketDc,
        existingOriginUrl: "https://acme.test:8443/Bitbucket/scm/web/shop.git",
        urls: validUrls,
      });
      for (const rogueOrigin of [
        "ssh://git@other.acme.test:2222/web/shop.git",
        "ssh://git@ssh.acme.test:2222/web/shop.git",
        "https://acme.test:8443/bitbucket/scm/web/shop.git",
      ]) {
        const rogueError = yield* verifyExistingOriginMatchesValidatedCloneUrls({
          provider: bitbucketDc,
          existingOriginUrl: rogueOrigin,
          urls: validUrls,
        }).pipe(Effect.flip);
        assert.include(rogueError.detail, "verified repository clone endpoints");
      }

      // Effective push URLs are also checked against validated clone endpoints.
      const roguePushError = yield* verifyExistingOriginMatchesValidatedCloneUrls({
        provider: bitbucketDc,
        existingOriginUrl: "https://acme.test:8443/Bitbucket/scm/web/shop.git",
        existingOriginPushUrls: ["https://acme.test:8443/bitbucket//scm/web/shop.git"],
        urls: validUrls,
      }).pipe(Effect.flip);
      assert.include(roguePushError.detail, "verified repository clone endpoints");

      // Mounted self-hosted bitbucket.* endpoints are admitted for bitbucket-data-center,
      // while bitbucket.org remains refused.
      const mountedBitbucket = yield* validateProviderEndpoint({
        operation: "lookupRepository",
        provider: bitbucketDc,
        providerBaseUrl: "https://bitbucket.example.test:8443/Bitbucket",
      });
      assert.strictEqual(mountedBitbucket.baseUrl, "https://bitbucket.example.test:8443/Bitbucket");
      const cloudRejected = yield* validateProviderEndpoint({
        operation: "lookupRepository",
        provider: bitbucketDc,
        providerBaseUrl: "https://bitbucket.org/Bitbucket",
      }).pipe(Effect.flip);
      assert.include(cloudRejected.detail, "does not match");

      // Validated SSH -> HTTPS clone fallback is admitted for the exact looked-up pair,
      // while unverified direct-URL SSH retries stay refused.
      assert.strictEqual(
        originCloneRetryUrl({
          provider: bitbucketDc,
          cloneUrl: validUrls.sshUrl,
          retryUrl: validUrls.url,
          validatedHttpsUrl: validUrls.url,
          validatedSshUrl: validUrls.sshUrl,
        }),
        validUrls.url,
      );
      assert.strictEqual(
        originCloneRetryUrl({
          provider: bitbucketDc,
          cloneUrl: validUrls.sshUrl,
          retryUrl: validUrls.url,
          validatedHttpsUrl: null,
          validatedSshUrl: null,
        }),
        null,
      );
    }),
);
