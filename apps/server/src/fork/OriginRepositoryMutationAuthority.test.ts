import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import type { RepositoryIdentity } from "@t3tools/contracts/environment";
import { SourceControlProviderKind } from "@t3tools/contracts/sourceControl";

import { sourceControlDefinitions } from "../sourceControl/sourceControlDefinitions.ts";
import * as VcsProcess from "../vcs/VcsProcess.ts";
import * as OriginRepositoryMutationAuthority from "./OriginRepositoryMutationAuthority.ts";

const expectedIdentity: RepositoryIdentity = {
  canonicalKey: "github.com/acme/web",
  locator: {
    source: "git-remote",
    remoteName: "origin",
    remoteUrl: "https://github.com/acme/web.git",
  },
  provider: SourceControlProviderKind.make("github"),
  displayName: "acme/web",
};

function output(stdout: string, exitCode = 0): VcsProcess.VcsProcessOutput {
  return {
    exitCode: ChildProcessSpawner.ExitCode(exitCode),
    stdout,
    stderr: "",
    stdoutTruncated: false,
    stderrTruncated: false,
    stdoutInvalidUtf8: false,
    stderrInvalidUtf8: false,
  };
}

function makeAuthority(
  run: VcsProcess.VcsProcess["Service"]["run"],
): Effect.Effect<OriginRepositoryMutationAuthority.OriginRepositoryMutationAuthority["Service"]> {
  return OriginRepositoryMutationAuthority.make.pipe(
    Effect.provide(
      Layer.mock(VcsProcess.VcsProcess)({
        run: (input) =>
          input.args[0] === "branch" || input.args[0] === "config"
            ? Effect.succeed(output(""))
            : run(input),
      }),
    ),
  );
}

it.effect("authorizes equivalent live origin fetch and push URLs", () =>
  Effect.gen(function* () {
    const calls: ReadonlyArray<string>[] = [];
    const authority = yield* makeAuthority((input) => {
      calls.push(input.args);
      return Effect.succeed(
        output(
          input.args.includes("--push")
            ? "git@github.com:acme/web.git\nssh://git@github.com/acme/web\n"
            : "https://github.com/acme/web.git\n",
        ),
      );
    });

    yield* authority.authorize({ cwd: "/workspace", expectedIdentity });

    assert.deepStrictEqual(calls, [
      ["remote", "get-url", "--all", "origin"],
      ["remote", "get-url", "--push", "--all", "origin"],
    ]);
  }),
);

it.effect("authorizes an Azure SSH origin whose projected key uses the web spelling", () =>
  Effect.gen(function* () {
    const remoteUrl = "git@ssh.dev.azure.com:v3/acme/platform/web";
    const authority = yield* makeAuthority(() => Effect.succeed(output(`${remoteUrl}\n`)));
    const canonicalKey = sourceControlDefinitions.repositoryKeyFromRemote(remoteUrl);
    assert.strictEqual(canonicalKey, "dev.azure.com/acme/platform/_git/web");

    yield* authority.authorize({
      cwd: "/workspace",
      expectedIdentity: {
        canonicalKey,
        locator: { source: "git-remote", remoteName: "origin", remoteUrl },
        provider: SourceControlProviderKind.make("azure-devops"),
      },
    });
  }),
);

it.effect(
  "authorizes refined Bitbucket Data Center HTTP /scm/ and separate-host SSH origins and rejects mismatches",
  () =>
    Effect.gen(function* () {
      const httpRemoteUrl = "https://acme.test:8443/Bitbucket/scm/web/shop.git";
      const httpAuthority = yield* makeAuthority(() =>
        Effect.succeed(output(`${httpRemoteUrl}\n`)),
      );
      yield* httpAuthority.authorize({
        cwd: "/workspace",
        expectedIdentity: {
          canonicalKey: "acme.test/web/shop",
          locator: { source: "git-remote", remoteName: "origin", remoteUrl: httpRemoteUrl },
          provider: SourceControlProviderKind.make("bitbucket-data-center"),
          webUrl: "https://acme.test:8443/Bitbucket/projects/WEB/repos/shop",
        },
      });

      const sshRemoteUrl = "ssh://git@ssh.acme.test:7999/web/shop.git";
      const sshAuthority = yield* makeAuthority(() => Effect.succeed(output(`${sshRemoteUrl}\n`)));
      yield* sshAuthority.authorize({
        cwd: "/workspace",
        expectedIdentity: {
          canonicalKey: "acme.test/web/shop",
          locator: { source: "git-remote", remoteName: "origin", remoteUrl: sshRemoteUrl },
          provider: SourceControlProviderKind.make("bitbucket-data-center"),
          webUrl: "https://acme.test:8443/Bitbucket/projects/WEB/repos/shop",
        },
      });

      const mismatchedMount = yield* Effect.flip(
        httpAuthority.authorize({
          cwd: "/workspace",
          expectedIdentity: {
            canonicalKey: "acme.test/web/shop",
            locator: { source: "git-remote", remoteName: "origin", remoteUrl: httpRemoteUrl },
            provider: SourceControlProviderKind.make("bitbucket-data-center"),
            webUrl: "https://acme.test:8443/bitbucket/projects/WEB/repos/shop",
          },
        }),
      );
      assert.strictEqual(mismatchedMount.reason, "expected-identity-invalid");

      // Live fetch/push URLs whose mount case changed from `/Bitbucket` to `/bitbucket` must fail.
      const changedFetchMountAuthority = yield* makeAuthority(() =>
        Effect.succeed(output("https://acme.test:8443/bitbucket/scm/web/shop.git\n")),
      );
      const liveFetchChanged = yield* Effect.flip(
        changedFetchMountAuthority.authorize({
          cwd: "/workspace",
          expectedIdentity: {
            canonicalKey: "acme.test/web/shop",
            locator: { source: "git-remote", remoteName: "origin", remoteUrl: httpRemoteUrl },
            provider: SourceControlProviderKind.make("bitbucket-data-center"),
            webUrl: "https://acme.test:8443/Bitbucket/projects/WEB/repos/shop",
          },
        }),
      );
      assert.strictEqual(liveFetchChanged.reason, "origin-changed");

      const changedPushMountAuthority = yield* makeAuthority((input) =>
        Effect.succeed(
          output(
            input.args.includes("--push")
              ? "https://acme.test:8443/bitbucket/scm/web/shop.git\n"
              : `${httpRemoteUrl}\n`,
          ),
        ),
      );
      const livePushChanged = yield* Effect.flip(
        changedPushMountAuthority.authorize({
          cwd: "/workspace",
          expectedIdentity: {
            canonicalKey: "acme.test/web/shop",
            locator: { source: "git-remote", remoteName: "origin", remoteUrl: httpRemoteUrl },
            provider: SourceControlProviderKind.make("bitbucket-data-center"),
            webUrl: "https://acme.test:8443/Bitbucket/projects/WEB/repos/shop",
          },
        }),
      );
      assert.strictEqual(livePushChanged.reason, "push-url-disagrees");

      const spoofedSshPushAuthority = yield* makeAuthority((input) =>
        Effect.succeed(
          output(
            input.args.includes("--push")
              ? "ssh://git@acme.test:8443/bitbucket/scm/web/shop.git\n"
              : `${httpRemoteUrl}\n`,
          ),
        ),
      );
      const spoofedSshPush = yield* Effect.flip(
        spoofedSshPushAuthority.authorize({
          cwd: "/workspace",
          expectedIdentity: {
            canonicalKey: "acme.test/web/shop",
            locator: { source: "git-remote", remoteName: "origin", remoteUrl: httpRemoteUrl },
            provider: SourceControlProviderKind.make("bitbucket-data-center"),
            webUrl: "https://acme.test:8443/Bitbucket/projects/WEB/repos/shop",
          },
        }),
      );
      assert.strictEqual(spoofedSshPush.reason, "push-url-disagrees");

      const fallbackBitbucketMalformedPushAuthority = yield* makeAuthority((input) =>
        Effect.succeed(
          output(
            input.args.includes("--push")
              ? "https://bitbucket.example.test/bitbucket//scm/web/shop.git\n"
              : "https://bitbucket.example.test/Bitbucket/scm/web/shop.git\n",
          ),
        ),
      );
      const fallbackBitbucketMalformedPush = yield* Effect.flip(
        fallbackBitbucketMalformedPushAuthority.authorize({
          cwd: "/workspace",
          expectedIdentity: {
            canonicalKey: "bitbucket.example.test/bitbucket/scm/web/shop",
            locator: {
              source: "git-remote",
              remoteName: "origin",
              remoteUrl: "https://bitbucket.example.test/Bitbucket/scm/web/shop.git",
            },
            provider: SourceControlProviderKind.make("bitbucket"),
          },
        }),
      );
      assert.strictEqual(fallbackBitbucketMalformedPush.reason, "push-url-disagrees");

      const fallbackBitbucketMalformedSshAuthority = yield* makeAuthority((input) =>
        Effect.succeed(
          output(
            input.args.includes("--push")
              ? "ssh://git@bitbucket.example.test:7999/web//shop.git\n"
              : "ssh://git@bitbucket.example.test:7999/web/shop.git\n",
          ),
        ),
      );
      const fallbackBitbucketMalformedSsh = yield* Effect.flip(
        fallbackBitbucketMalformedSshAuthority.authorize({
          cwd: "/workspace",
          expectedIdentity: {
            canonicalKey: "bitbucket.example.test/web/shop",
            locator: {
              source: "git-remote",
              remoteName: "origin",
              remoteUrl: "ssh://git@bitbucket.example.test:7999/web/shop.git",
            },
            provider: SourceControlProviderKind.make("bitbucket"),
          },
        }),
      );
      assert.strictEqual(fallbackBitbucketMalformedSsh.reason, "push-url-disagrees");
    }),
);

it.effect("rejects a projected identity that is not exact origin without inspecting git", () =>
  Effect.gen(function* () {
    let calls = 0;
    const authority = yield* makeAuthority(() => {
      calls += 1;
      return Effect.succeed(output("https://github.com/acme/web.git\n"));
    });

    const error = yield* Effect.flip(
      authority.authorize({
        cwd: "/workspace",
        expectedIdentity: {
          ...expectedIdentity,
          locator: { ...expectedIdentity.locator, remoteName: "upstream" },
        },
      }),
    );

    assert.strictEqual(error.reason, "expected-identity-invalid");
    assert.strictEqual(calls, 0);
  }),
);

it.effect("rejects a live origin that changed after projection", () =>
  Effect.gen(function* () {
    let calls = 0;
    const authority = yield* makeAuthority(() => {
      calls += 1;
      return Effect.succeed(output("https://github.com/other/web.git\n"));
    });

    const error = yield* Effect.flip(authority.authorize({ cwd: "/workspace", expectedIdentity }));

    assert.strictEqual(error.reason, "origin-changed");
    assert.strictEqual(calls, 1);
  }),
);

it.effect("rejects when any live origin push URL disagrees", () =>
  Effect.gen(function* () {
    const authority = yield* makeAuthority((input) =>
      Effect.succeed(
        output(
          input.args.includes("--push")
            ? "https://github.com/acme/web.git\nhttps://github.com/other/web.git\n"
            : "https://github.com/acme/web.git\n",
        ),
      ),
    );

    const error = yield* Effect.flip(authority.authorize({ cwd: "/workspace", expectedIdentity }));

    assert.strictEqual(error.reason, "push-url-disagrees");
  }),
);

it.effect("rejects an origin push URL on a different non-default port", () =>
  Effect.gen(function* () {
    const portIdentity: RepositoryIdentity = {
      ...expectedIdentity,
      canonicalKey: "github.example.test/acme/web",
      locator: {
        ...expectedIdentity.locator,
        remoteUrl: "https://github.example.test:8443/acme/web.git",
      },
    };
    const authority = yield* makeAuthority((input) =>
      Effect.succeed(
        output(
          input.args.includes("--push")
            ? "https://github.example.test:9443/acme/web.git\n"
            : "https://github.example.test:8443/acme/web.git\n",
        ),
      ),
    );

    const error = yield* Effect.flip(
      authority.authorize({ cwd: "/workspace", expectedIdentity: portIdentity }),
    );

    assert.strictEqual(error.reason, "push-url-disagrees");
  }),
);

it.effect("fails closed when exact origin is unavailable", () =>
  Effect.gen(function* () {
    const authority = yield* makeAuthority(() => Effect.succeed(output("", 2)));

    const error = yield* Effect.flip(authority.authorize({ cwd: "/workspace", expectedIdentity }));

    assert.strictEqual(error.reason, "origin-unavailable");
  }),
);

it.effect.each(["remote.pushDefault", "branch.main.pushRemote"])(
  "revalidates live %s before allowing hosted mutations",
  (redirectKey) =>
    Effect.gen(function* () {
      const authority = yield* OriginRepositoryMutationAuthority.make.pipe(
        Effect.provide(
          Layer.mock(VcsProcess.VcsProcess)({
            run: (input) =>
              Effect.succeed(
                output(
                  input.args[0] === "remote"
                    ? expectedIdentity.locator.remoteUrl
                    : input.args[0] === "branch"
                      ? "main"
                      : input.args.at(-1) === redirectKey
                        ? "upstream"
                        : "",
                ),
              ),
          }),
        ),
      );
      const error = yield* authority
        .authorize({ cwd: "/replacement", expectedIdentity })
        .pipe(Effect.flip);
      assert.equal(error.reason, "push-redirect");
    }),
);
