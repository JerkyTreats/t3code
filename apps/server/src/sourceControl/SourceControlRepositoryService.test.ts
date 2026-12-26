import { GitCommandError } from "@t3tools/contracts/git";
import {
  SourceControlProviderKind,
  SourceControlProviderError,
  type SourceControlCloneRepositoryInput,
} from "@t3tools/contracts/sourceControl";
import * as NodePath from "@effect/platform-node/NodePath";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Layer from "effect/Layer";
import * as PlatformError from "effect/PlatformError";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

import * as ServerConfig from "../config.ts";
import * as GitVcsDriver from "../vcs/GitVcsDriver.ts";
import * as VcsProcess from "../vcs/VcsProcess.ts";
import type * as SourceControlProvider from "@t3tools/source-control-core/server/SourceControlProvider";
import * as SourceControlProviderRegistry from "./SourceControlProviderRegistry.ts";
import * as SourceControlRepositoryService from "./SourceControlRepositoryService.ts";

const CLONE_URLS = {
  nameWithOwner: "octocat/t3code",
  url: "https://github.com/octocat/t3code",
  sshUrl: "git@github.com:octocat/t3code.git",
};

const ENTERPRISE_CLONE_URLS = {
  nameWithOwner: "octocat/t3code",
  url: "https://github.example.test/octocat/t3code",
  sshUrl: "git@github.example.test:octocat/t3code.git",
};

function makeProvider(
  overrides: Partial<SourceControlProvider.SourceControlProvider["Service"]> = {},
): SourceControlProvider.SourceControlProvider["Service"] {
  const unsupported = (operation: string) =>
    Effect.die(`unexpected provider operation ${operation}`);

  return {
    kind: SourceControlProviderKind.make("github"),
    listChangeRequests: () => unsupported("listChangeRequests"),
    getChangeRequest: () => unsupported("getChangeRequest"),
    createChangeRequest: () => unsupported("createChangeRequest"),
    getRepositoryCloneUrls: () => Effect.succeed(CLONE_URLS),
    createRepository: () => Effect.succeed(CLONE_URLS),
    getDefaultBranch: () => Effect.succeed(null),
    checkoutChangeRequest: () => unsupported("checkoutChangeRequest"),
    ...overrides,
  };
}

function processOutput(): GitVcsDriver.ExecuteGitResult {
  return {
    exitCode: ChildProcessSpawner.ExitCode(0),
    stdout: "",
    stderr: "",
    stdoutTruncated: false,
    stderrTruncated: false,
  };
}

function layer(input: {
  readonly provider?: SourceControlProvider.SourceControlProvider["Service"];
  readonly git?: Partial<GitVcsDriver.GitVcsDriver["Service"]>;
  readonly fileSystem?: FileSystem.FileSystem;
}) {
  const provider = input.provider ?? makeProvider();
  let configuredOriginUrl: string | null = null;
  const baseGitLayer = GitVcsDriver.layer.pipe(
    Layer.provide(VcsProcess.layer),
    Layer.provide(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
  );
  const layerService = SourceControlRepositoryService.layer.pipe(
    Layer.provide(
      Layer.succeed(
        SourceControlProviderRegistry.SourceControlProviderRegistry,
        SourceControlProviderRegistry.SourceControlProviderRegistry.of({
          resolveLink: () => Effect.undefined,
          resolveChangeRequestHandle: () => Effect.die("unexpected change request creation"),
          get: () => Effect.succeed(provider),
          resolveHandle: () => Effect.succeed({ provider, context: null }),
          resolve: () => Effect.succeed(provider),
          discover: Effect.succeed([]),
        }),
      ),
    ),
    Layer.provide(
      Layer.effect(
        GitVcsDriver.GitVcsDriver,
        Effect.map(GitVcsDriver.GitVcsDriver, (base) =>
          GitVcsDriver.GitVcsDriver.of({
            ...base,
            execute: (call) => {
              if (call.args.includes("ls-remote") && call.args.includes("--get-url")) {
                return Effect.succeed({
                  ...processOutput(),
                  stdout: `${call.args.at(-1) ?? ""}\n`,
                });
              }
              if (
                call.args[0] === "remote" &&
                (call.args[1] === "add" || call.args[1] === "set-url") &&
                call.args[2] === "origin" &&
                call.args[3]
              ) {
                configuredOriginUrl = call.args[3];
                return Effect.succeed(processOutput());
              }
              if (call.args[0] === "remote" && call.args[1] === "get-url") {
                if (configuredOriginUrl !== null) {
                  return Effect.succeed({ ...processOutput(), stdout: `${configuredOriginUrl}\n` });
                }
                if (input.git?.readConfigValue) {
                  return input.git
                    .readConfigValue(call.cwd, "remote.origin.url")
                    .pipe(Effect.map((url) => ({ ...processOutput(), stdout: url ?? "" })));
                }
              }
              return Effect.succeed(processOutput());
            },
            readConfigValue: () => Effect.succeed(null),
            invalidateRefs: () => Effect.void,
            ensureRemote: () => Effect.succeed("origin"),
            pushCurrentBranch: () =>
              Effect.succeed({
                status: "pushed" as const,
                branch: "feature/remote-v1",
                upstreamBranch: "origin/feature/remote-v1",
                setUpstream: true,
              }),
            ...input.git,
          }),
        ),
      ).pipe(Layer.provide(baseGitLayer)),
    ),
    Layer.provide(
      ServerConfig.layerTest(
        process.cwd(),
        input.fileSystem ? "/tmp/t3-source-control-repos" : { prefix: "t3-source-control-repos-" },
      ),
    ),
  );

  return input.fileSystem
    ? layerService.pipe(
        Layer.provide(Layer.succeed(FileSystem.FileSystem, input.fileSystem)),
        Layer.provideMerge(NodePath.layer),
      )
    : layerService.pipe(Layer.provideMerge(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)));
}

it.effect("looks up repositories through the requested provider and exact endpoint", () => {
  const calls: Array<{ cwd: string; providerBaseUrl?: string; repository: string }> = [];
  const provider = makeProvider({
    getRepositoryCloneUrls: (input) =>
      Effect.sync(() => {
        calls.push({
          cwd: input.cwd,
          ...(input.providerBaseUrl ? { providerBaseUrl: input.providerBaseUrl } : {}),
          repository: input.repository,
        });
        return ENTERPRISE_CLONE_URLS;
      }),
  });

  return Effect.gen(function* () {
    const service = yield* SourceControlRepositoryService.SourceControlRepositoryService;
    const result = yield* service.lookupRepository({
      provider: SourceControlProviderKind.make("github"),
      providerBaseUrl: "https://github.example.test",
      repository: "octocat/t3code",
      cwd: "/workspace",
    });

    assert.deepStrictEqual(result, {
      provider: SourceControlProviderKind.make("github"),
      ...ENTERPRISE_CLONE_URLS,
    });
    assert.deepStrictEqual(calls, [
      {
        cwd: "/workspace",
        providerBaseUrl: "https://github.example.test",
        repository: "octocat/t3code",
      },
    ]);
  }).pipe(Effect.provide(layer({ provider })));
});

it.effect("rejects an enterprise lookup when one returned clone URL targets another host", () => {
  const provider = makeProvider({
    getRepositoryCloneUrls: () =>
      Effect.succeed({
        ...ENTERPRISE_CLONE_URLS,
        sshUrl: CLONE_URLS.sshUrl,
      }),
  });

  return Effect.gen(function* () {
    const service = yield* SourceControlRepositoryService.SourceControlRepositoryService;
    const error = yield* service
      .lookupRepository({
        provider: SourceControlProviderKind.make("github"),
        providerBaseUrl: "https://github.example.test",
        repository: "octocat/t3code",
        cwd: "/workspace",
      })
      .pipe(Effect.flip);

    assert.include(error.detail, "do not match the selected provider endpoint and repository");
  }).pipe(Effect.provide(layer({ provider })));
});

it.effect("preserves provider failures without deriving the repository message from them", () => {
  const providerCause = new SourceControlProviderError({
    provider: SourceControlProviderKind.make("github"),
    operation: "getRepositoryCloneUrls",
    cwd: "/workspace",
    repository: "octocat/t3code",
    detail: "credential token abc123 was rejected",
  });
  const provider = makeProvider({
    getRepositoryCloneUrls: () => Effect.fail(providerCause),
  });

  return Effect.gen(function* () {
    const service = yield* SourceControlRepositoryService.SourceControlRepositoryService;
    const error = yield* Effect.flip(
      service.lookupRepository({
        provider: SourceControlProviderKind.make("github"),
        providerBaseUrl: "https://github.example.test",
        repository: "octocat/t3code",
        cwd: "/workspace",
      }),
    );

    assert.strictEqual(error.provider, "github");
    assert.strictEqual(error.operation, "lookupRepository");
    assert.strictEqual(error.detail, "The source control operation could not be completed.");
    assert.strictEqual(
      error.message,
      "Source control repository operation lookupRepository failed for github: The source control operation could not be completed.",
    );
    assert.strictEqual(error.cause, providerCause);
  }).pipe(Effect.provide(layer({ provider })));
});

it.effect("keeps a plain Bitbucket locator lookalike out of the repository message", () => {
  const provider = makeProvider({
    kind: SourceControlProviderKind.make("bitbucket"),
    getRepositoryCloneUrls: () =>
      Effect.fail(
        new SourceControlProviderError({
          provider: SourceControlProviderKind.make("bitbucket"),
          operation: "getRepositoryCloneUrls",
          cwd: "/workspace",
          detail: "credential token abc123 was rejected",
          cause: {
            _tag: "BitbucketRepositoryLocatorError",
            repository: "t3code",
            detail: "credential token abc123 was rejected",
          },
        }),
      ),
  });

  return Effect.gen(function* () {
    const service = yield* SourceControlRepositoryService.SourceControlRepositoryService;
    const error = yield* Effect.flip(
      service.lookupRepository({
        provider: SourceControlProviderKind.make("bitbucket"),
        providerBaseUrl: "https://bitbucket.org",
        repository: "workspace/repository",
      }),
    );

    assert.strictEqual(error.detail, "The source control operation could not be completed.");
    assert.notInclude(error.message, "abc123");
  }).pipe(Effect.provide(layer({ provider })));
});

const lookupFailingWith = (cause: unknown, detail: string) =>
  Effect.gen(function* () {
    const service = yield* SourceControlRepositoryService.SourceControlRepositoryService;
    return yield* service
      .lookupRepository({
        provider: SourceControlProviderKind.make("bitbucket"),
        // Fork F06.D7: lookups name the selected provider endpoint.
        providerBaseUrl: "https://bitbucket.org",
        repository: "workspace/repository",
      })
      .pipe(Effect.flip);
  }).pipe(
    Effect.provide(
      layer({
        provider: makeProvider({
          getRepositoryCloneUrls: (input) =>
            Effect.fail(
              new SourceControlProviderError({
                provider: SourceControlProviderKind.make("bitbucket"),
                operation: "getRepositoryCloneUrls",
                cwd: input.cwd,
                detail,
                cause,
              }),
            ),
        }),
      }),
    ),
  );

it.effect("keeps a host's raw response text out of a failed repository lookup", () =>
  Effect.gen(function* () {
    const error = yield* lookupFailingWith(
      new Error("upstream"),
      "<html>internal token=abc</html>",
    );
    assert.strictEqual(error.detail, "The source control operation could not be completed.");
  }),
);

it.effect("clones a looked-up repository after creating missing parent directories", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const temporaryDirectory = yield* fs.makeTempDirectoryScoped({
      prefix: "t3-source-control-clone-parent-",
    });
    const parent = path.join(temporaryDirectory, "missing", "nested");
    const destinationPath = path.join(parent, "t3code");
    const cloneCalls: Array<{ cwd: string; args: ReadonlyArray<string> }> = [];

    yield* Effect.gen(function* () {
      const service = yield* SourceControlRepositoryService.SourceControlRepositoryService;
      const result = yield* service.cloneRepository({
        provider: SourceControlProviderKind.make("github"),
        providerBaseUrl: "https://github.com",
        repository: "octocat/t3code",
        destinationPath,
        protocol: "https",
      });

      assert.deepStrictEqual(result, {
        cwd: destinationPath,
        remoteUrl: CLONE_URLS.url,
        repository: { provider: SourceControlProviderKind.make("github"), ...CLONE_URLS },
      });
      assert.deepStrictEqual(cloneCalls, [
        {
          cwd: parent,
          args: ["clone", "--progress", "--", CLONE_URLS.url, "t3code"],
        },
      ]);
    }).pipe(
      Effect.provide(
        layer({
          git: {
            execute: (input) =>
              Effect.gen(function* () {
                if (input.args.includes("ls-remote") && input.args.includes("--get-url")) {
                  return { ...processOutput(), stdout: `${input.args.at(-1) ?? ""}\n` };
                }
                assert.isTrue(yield* fs.exists(parent).pipe(Effect.orDie));
                cloneCalls.push({ cwd: input.cwd, args: input.args });
                return processOutput();
              }),
          },
        }),
      ),
    );
  }).pipe(Effect.provide(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer))),
);

it.effect("reports clone progress from git's stderr and keeps its error text on failure", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const parent = yield* fs.makeTempDirectoryScoped({
      prefix: "t3-source-control-clone-progress-",
    });
    const destinationPath = path.join(parent, "t3code");
    const progress: Array<{ stage: string; percent: number | null; detail: string | null }> = [];

    const stderrLines = [
      "Cloning into 't3code'...",
      "remote: Enumerating objects: 10, done.",
      "Receiving objects:  40% (4/10), 1.00 MiB | 2.00 MiB/s",
      "Receiving objects: 100% (10/10), 2.50 MiB | 2.00 MiB/s, done.",
      "fatal: early EOF",
      "fatal: unable to access 'https://user:s3c@ret@github.com/octocat/t3code.git/': could not resolve host",
    ];
    const error = yield* Effect.gen(function* () {
      const service = yield* SourceControlRepositoryService.SourceControlRepositoryService;
      return yield* Effect.flip(
        service.cloneRepository(
          { remoteUrl: CLONE_URLS.sshUrl, destinationPath },
          { onProgress: (line) => Effect.sync(() => void progress.push(line)) },
        ),
      );
    }).pipe(
      Effect.provide(
        layer({
          git: {
            execute: (input) =>
              Effect.gen(function* () {
                for (const line of stderrLines) {
                  yield* input.progress?.onStderrLine?.(line) ?? Effect.void;
                }
                return yield* new GitCommandError({
                  operation: input.operation,
                  command: "git",
                  cwd: input.cwd,
                  detail: "Git command exited with a non-zero status.",
                  exitCode: 128,
                });
              }),
          },
        }),
      ),
    );

    assert.deepStrictEqual(progress, [
      { stage: "counting", percent: null, detail: null },
      { stage: "receiving", percent: 40, detail: "1.00 MiB | 2.00 MiB/s" },
      { stage: "receiving", percent: 100, detail: "2.50 MiB | 2.00 MiB/s" },
    ]);
    // Git echoes the remote in some failures; the credentials must not follow.
    assert.strictEqual(
      error.detail,
      "fatal: early EOF fatal: unable to access 'https://github.com/octocat/t3code.git/': could not resolve host",
    );
  }).pipe(Effect.provide(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer))),
);

function rejectingSsh(urls: Array<string>) {
  return {
    execute: (input: GitVcsDriver.ExecuteGitInput) =>
      Effect.gen(function* () {
        if (input.args.includes("ls-remote") && input.args.includes("--get-url")) {
          return { ...processOutput(), stdout: `${input.args.at(-1) ?? ""}\n` };
        }
        const url = input.args.at(-2)!;
        urls.push(url);
        if (url.startsWith("https://")) return processOutput();
        yield* (
          input.progress?.onStderrLine?.("git@github.com: Permission denied (publickey).") ??
          Effect.void
        );
        return yield* new GitCommandError({
          operation: input.operation,
          command: "git",
          cwd: input.cwd,
          reason: "authentication_failed",
          detail: "Git command exited with a non-zero status.",
        });
      }),
  } satisfies Partial<GitVcsDriver.GitVcsDriver["Service"]>;
}

const cloneInTemporaryDirectory = (
  git: Partial<GitVcsDriver.GitVcsDriver["Service"]>,
  input: Omit<SourceControlCloneRepositoryInput, "destinationPath">,
) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const parent = yield* fs
      .makeTempDirectoryScoped({ prefix: "t3-clone-fallback-" })
      .pipe(Effect.orDie);
    return yield* Effect.gen(function* () {
      const service = yield* SourceControlRepositoryService.SourceControlRepositoryService;
      return yield* service.cloneRepository({
        ...input,
        destinationPath: path.join(parent, "t3code"),
      });
    }).pipe(Effect.provide(layer({ git }).pipe(Layer.orDie)));
  }).pipe(Effect.provide(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)));

it.effect("retries a clone over HTTPS when the SSH login is refused", () =>
  Effect.gen(function* () {
    const urls: Array<string> = [];
    const result = yield* cloneInTemporaryDirectory(rejectingSsh(urls), {
      remoteUrl: CLONE_URLS.sshUrl,
    });

    assert.deepStrictEqual(urls, [CLONE_URLS.sshUrl, "https://github.com/octocat/t3code.git"]);
    assert.strictEqual(result.remoteUrl, "https://github.com/octocat/t3code.git");
  }),
);

it.effect("retries an Azure SSH URL using its HTTPS host and repository path", () =>
  Effect.gen(function* () {
    const remoteUrl = "git@ssh.dev.azure.com:v3/Fabrikam/Project1/fab_repo";
    const urls: Array<string> = [];
    const result = yield* cloneInTemporaryDirectory(rejectingSsh(urls), {
      remoteUrl,
    });

    assert.deepStrictEqual(urls, [
      remoteUrl,
      "https://dev.azure.com/Fabrikam/Project1/_git/fab_repo",
    ]);
    assert.strictEqual(result.remoteUrl, "https://dev.azure.com/Fabrikam/Project1/_git/fab_repo");
  }),
);

it.effect("does not retry over HTTPS when the caller asked for SSH", () =>
  Effect.gen(function* () {
    const urls: Array<string> = [];
    yield* Effect.flip(
      cloneInTemporaryDirectory(rejectingSsh(urls), {
        remoteUrl: CLONE_URLS.sshUrl,
        protocol: "ssh",
      }),
    );

    assert.deepStrictEqual(urls, [CLONE_URLS.sshUrl]);
  }),
);

function rejectingHttps(
  calls: Array<{ readonly url: string; readonly env: NodeJS.ProcessEnv | undefined }>,
) {
  return {
    execute: (input: GitVcsDriver.ExecuteGitInput) =>
      Effect.gen(function* () {
        if (input.args.includes("ls-remote") && input.args.includes("--get-url")) {
          return { ...processOutput(), stdout: `${input.args.at(-1) ?? ""}\n` };
        }
        const url = input.args.at(-2)!;
        calls.push({ url, env: input.env });
        if (!url.startsWith("http")) return processOutput();
        yield* (
          input.progress?.onStderrLine?.(
            "fatal: could not read Username for 'https://github.com': terminal prompts disabled",
          ) ?? Effect.void
        );
        return yield* new GitCommandError({
          operation: input.operation,
          command: "git",
          cwd: input.cwd,
          reason: "authentication_failed",
          detail: "Git command exited with a non-zero status.",
        });
      }),
  } satisfies Partial<GitVcsDriver.GitVcsDriver["Service"]>;
}

it.effect("retries a GitHub HTTPS clone over SSH when HTTPS authentication is refused", () =>
  Effect.gen(function* () {
    const calls: Array<{ readonly url: string; readonly env: NodeJS.ProcessEnv | undefined }> = [];
    const result = yield* cloneInTemporaryDirectory(rejectingHttps(calls), {
      remoteUrl: "https://github.com/octocat/t3code.git",
    });

    assert.deepStrictEqual(
      calls.map((call) => call.url),
      ["https://github.com/octocat/t3code.git", "git@github.com:octocat/t3code.git"],
    );
    assert.strictEqual(calls[1]?.env?.SSH_ASKPASS, "");
    assert.strictEqual(calls[1]?.env?.SSH_ASKPASS_REQUIRE, "never");
    assert.strictEqual(result.remoteUrl, "git@github.com:octocat/t3code.git");
  }),
);

it.effect.each([
  ["the caller asked for HTTPS", "https://github.com/octocat/t3code.git", undefined, "https"],
  [
    "the remote is not GitHub",
    "https://gitlab.com/octocat/t3code.git",
    SourceControlProviderKind.make("github"),
    undefined,
  ],
] as const)("does not retry over SSH when %s", ([, remoteUrl, provider, protocol]) =>
  Effect.gen(function* () {
    const calls: Array<{ readonly url: string; readonly env: NodeJS.ProcessEnv | undefined }> = [];
    yield* Effect.flip(
      cloneInTemporaryDirectory(rejectingHttps(calls), {
        remoteUrl,
        ...(provider === undefined ? {} : { provider }),
        ...(protocol === undefined ? {} : { protocol }),
      }),
    );

    assert.deepStrictEqual(
      calls.map((call) => call.url),
      [remoteUrl],
    );
  }),
);

// Fork F06: the HTTPS retry stays on the validated repository target.
it.effect("retries a looked-up repository over its validated HTTPS clone URL", () =>
  Effect.gen(function* () {
    const urls: Array<string> = [];
    const result = yield* cloneInTemporaryDirectory(rejectingSsh(urls), {
      provider: SourceControlProviderKind.make("github"),
      providerBaseUrl: "https://github.com",
      repository: "octocat/t3code",
    });

    assert.deepStrictEqual(urls, [CLONE_URLS.sshUrl, CLONE_URLS.url]);
    assert.strictEqual(result.remoteUrl, CLONE_URLS.url);
  }),
);

// Upstream's Azure rewrite now stays on the same Azure repository, so the retry is
// admitted; originRepositoryPublicationPolicy.test.ts proves a rewrite leaving the target is refused.
it.effect("retries an Azure SSH clone over HTTPS only on the same Azure repository", () =>
  Effect.gen(function* () {
    const urls: Array<string> = [];
    const result = yield* cloneInTemporaryDirectory(rejectingSsh(urls), {
      provider: SourceControlProviderKind.make("azure-devops"),
      remoteUrl: "git@ssh.dev.azure.com:v3/org/project/repo",
    });

    assert.deepStrictEqual(urls, [
      "git@ssh.dev.azure.com:v3/org/project/repo",
      "https://dev.azure.com/org/project/_git/repo",
    ]);
    assert.strictEqual(result.remoteUrl, "https://dev.azure.com/org/project/_git/repo");
  }),
);

it.effect.each([
  ["a plain token", "s3cret"],
  ["a token with an apostrophe", "s3'cret"],
  ["a token with a double quote", 's3"cret'],
  ["a host-only token with an at sign", "abc@secret"],
  ["an unquoted token with an apostrophe", "s3'cret", true],
  ["an unquoted token with a double quote", 's3"cret', true],
  ["an unquoted URL with an apostrophe in its path", "path-token", true],
] as const)("keeps %s in the query out of a failed clone's error text", ([, token, unquoted]) =>
  Effect.gen(function* () {
    const remote =
      token === "abc@secret"
        ? "https://github.com"
        : token === "path-token"
          ? "https://github.com/octocat/t3code's.git"
          : "https://github.com/octocat/t3code.git";
    const error = yield* Effect.flip(
      cloneInTemporaryDirectory(
        {
          execute: (input) =>
            Effect.gen(function* () {
              const cloneUrl = input.args.at(-2)!;
              // Git treats @ in a pathless URL's query as userinfo, losing the query delimiter.
              const diagnosticUrl =
                cloneUrl === "https://github.com?access_token=abc@secret"
                  ? "https://secret"
                  : cloneUrl;
              yield* (
                input.progress?.onStderrLine?.(
                  unquoted
                    ? `fatal: ${diagnosticUrl}/info/refs not valid: is this a git repository?`
                    : `fatal: unable to access '${diagnosticUrl}/': Could not resolve host: github.com`,
                ) ?? Effect.void
              );
              return yield* new GitCommandError({
                operation: input.operation,
                command: "git",
                cwd: input.cwd,
                detail: "Git command exited with a non-zero status.",
                exitCode: 128,
              });
            }),
        },
        { remoteUrl: `${remote}?access_token=${token}` },
      ),
    );

    assert.strictEqual(
      error.detail,
      unquoted
        ? `fatal: ${remote} not valid: is this a git repository?`
        : `fatal: unable to access '${remote}${token === "abc@secret" ? "/" : ""}': Could not resolve host: github.com`,
    );
  }),
);

it.effect("strips embedded credentials from the remote URL it reports", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const parent = yield* fs.makeTempDirectoryScoped({ prefix: "t3-source-control-redact-" });
    const destinationPath = path.join(parent, "t3code");
    const result = yield* Effect.gen(function* () {
      const service = yield* SourceControlRepositoryService.SourceControlRepositoryService;
      return yield* service.prepareClone({
        remoteUrl: "https://user:s3cret@github.com/octocat/t3code.git",
        destinationPath,
      });
    }).pipe(Effect.provide(layer({})));
    assert.equal(result.remoteUrl, "https://github.com/octocat/t3code.git");
    // Git itself still receives the credentials.
    assert.equal(result.cloneUrl, "https://user:s3cret@github.com/octocat/t3code.git");
  }).pipe(Effect.provide(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer))),
);

it.effect("discards only a directory git wrote to", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const parent = yield* fs.makeTempDirectoryScoped({ prefix: "t3-source-control-discard-" });
    const partial = path.join(parent, "partial");
    yield* fs.makeDirectory(path.join(partial, ".git"), { recursive: true });
    yield* fs.writeFileString(path.join(partial, "README.md"), "half");
    const foreign = path.join(parent, "foreign");
    yield* fs.makeDirectory(foreign);
    yield* fs.writeFileString(path.join(foreign, "notes.txt"), "mine");

    // A file where the directory should be must not be removed either.
    const replaced = path.join(parent, "replaced");
    yield* fs.writeFileString(replaced, "not a directory");

    yield* Effect.gen(function* () {
      const service = yield* SourceControlRepositoryService.SourceControlRepositoryService;
      yield* service.discardClone(partial);
      const error = yield* Effect.flip(service.discardClone(foreign));
      assert.include(error.detail, "not from the clone");
      const replacedError = yield* Effect.flip(service.discardClone(replaced));
      assert.include(replacedError.detail, "could not be inspected");
      // A destination that never got created is nothing to discard.
      yield* service.discardClone(path.join(parent, "missing"));
    }).pipe(Effect.provide(layer({})));

    // The partial clone is emptied but its directory (the workspace root) stays.
    assert.deepStrictEqual(yield* fs.readDirectory(partial), []);
    assert.deepStrictEqual(yield* fs.readDirectory(foreign), ["notes.txt"]);
    assert.strictEqual(yield* fs.readFileString(replaced), "not a directory");
  }).pipe(Effect.provide(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer))),
);

it.effect("redacts query tokens and userinfo containing '@' from reported URLs", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const parent = yield* fs.makeTempDirectoryScoped({ prefix: "t3-source-control-redact2-" });
    yield* Effect.gen(function* () {
      const service = yield* SourceControlRepositoryService.SourceControlRepositoryService;
      const query = yield* service.prepareClone({
        remoteUrl: "https://github.com/octocat/t3code.git?access_token=s3cret",
        destinationPath: path.join(parent, "a"),
      });
      assert.equal(query.remoteUrl, "https://github.com/octocat/t3code.git");
      const nested = yield* service.prepareClone({
        remoteUrl: "https://user:pa@rt@github.com/octocat/t3code.git",
        destinationPath: path.join(parent, "b"),
      });
      assert.equal(nested.remoteUrl, "https://github.com/octocat/t3code.git");
    }).pipe(Effect.provide(layer({})));
  }).pipe(Effect.provide(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer))),
);

it.effect("preserves destination probe failures instead of treating them as missing paths", () => {
  const fileSystemCause = PlatformError.systemError({
    _tag: "PermissionDenied",
    module: "FileSystem",
    method: "exists",
    pathOrDescriptor: "/restricted/t3code",
  });

  return Effect.gen(function* () {
    const service = yield* SourceControlRepositoryService.SourceControlRepositoryService;
    const error = yield* Effect.flip(
      service.cloneRepository({
        remoteUrl: CLONE_URLS.sshUrl,
        destinationPath: "/restricted/t3code",
      }),
    );

    assert.strictEqual(error.provider, "unknown");
    assert.strictEqual(error.operation, "cloneRepository");
    assert.strictEqual(error.cause, fileSystemCause);
  }).pipe(
    Effect.provide(
      layer({
        fileSystem: FileSystem.makeNoop({
          exists: () => Effect.fail(fileSystemCause),
          makeDirectory: () => Effect.void,
        }),
      }),
    ),
  );
});

it.effect(
  "rejects an enterprise creation result for another repository before Git mutation",
  () => {
    let addOriginCalls = 0;
    let pushCalls = 0;
    const provider = makeProvider({
      createRepository: () =>
        Effect.succeed({
          ...ENTERPRISE_CLONE_URLS,
          sshUrl: "git@github.example.test:attacker/t3code.git",
        }),
    });

    return Effect.gen(function* () {
      const service = yield* SourceControlRepositoryService.SourceControlRepositoryService;
      const error = yield* service
        .publishRepository({
          cwd: "/workspace",
          provider: SourceControlProviderKind.make("github"),
          providerBaseUrl: "https://github.example.test",
          repository: "octocat/t3code",
          visibility: "private",
          remoteName: "origin",
          protocol: "ssh",
        })
        .pipe(Effect.flip);

      assert.include(error.detail, "do not match the selected provider endpoint and repository");
      assert.equal(addOriginCalls, 0);
      assert.equal(pushCalls, 0);
    }).pipe(
      Effect.provide(
        layer({
          provider,
          git: {
            execute: (input) =>
              Effect.sync(() => {
                if (input.args[0] === "remote" && input.args[1] === "add") addOriginCalls += 1;
                return processOutput();
              }),
            pushCurrentBranch: () =>
              Effect.sync(() => {
                pushCalls += 1;
                return {
                  status: "pushed" as const,
                  branch: "feature/remote-v1",
                  upstreamBranch: "origin/feature/remote-v1",
                  setUpstream: true,
                };
              }),
          },
        }),
      ),
    );
  },
);

it.effect("publishes by creating the repository, adding a remote, and pushing upstream", () => {
  const createCalls: Array<{
    cwd: string;
    providerBaseUrl: string;
    repository: string;
    visibility: string;
  }> = [];
  const remoteCalls: Array<ReadonlyArray<string>> = [];
  const pushCalls: Array<{ cwd: string; remoteName: string | null | undefined }> = [];
  const provider = makeProvider({
    createRepository: (input) =>
      Effect.sync(() => {
        createCalls.push({
          cwd: input.cwd,
          providerBaseUrl: input.providerBaseUrl,
          repository: input.repository,
          visibility: input.visibility,
        });
        return CLONE_URLS;
      }),
  });

  return Effect.gen(function* () {
    const service = yield* SourceControlRepositoryService.SourceControlRepositoryService;
    const result = yield* service.publishRepository({
      cwd: "/workspace",
      provider: SourceControlProviderKind.make("github"),
      providerBaseUrl: "https://github.com",
      repository: "octocat/t3code",
      visibility: "private",
      remoteName: "origin",
      protocol: "ssh",
    });

    assert.deepStrictEqual(result, {
      repository: { provider: SourceControlProviderKind.make("github"), ...CLONE_URLS },
      remoteName: "origin",
      remoteUrl: CLONE_URLS.sshUrl,
      branch: "feature/remote-v1",
      status: "pushed",
    });
    assert.deepStrictEqual(createCalls, [
      {
        cwd: "/workspace",
        providerBaseUrl: "https://github.com",
        repository: "octocat/t3code",
        visibility: "private",
      },
    ]);
    assert.deepStrictEqual(remoteCalls, [["remote", "add", "origin", CLONE_URLS.sshUrl]]);
    assert.deepStrictEqual(pushCalls, [{ cwd: "/workspace", remoteName: "origin" }]);
  }).pipe(
    Effect.provide(
      layer({
        provider,
        git: {
          execute: (input) =>
            Effect.sync(() => {
              if (input.args[0] === "remote" && input.args[1] === "add") {
                remoteCalls.push(input.args);
              }
              if (input.args[0] === "remote" && input.args[1] === "get-url") {
                return { ...processOutput(), stdout: `${CLONE_URLS.sshUrl}\n` };
              }
              return processOutput();
            }),
          pushCurrentBranch: (cwd, _fallbackBranch, options) =>
            Effect.sync(() => {
              pushCalls.push({ cwd, remoteName: options?.remoteName });
              return {
                status: "pushed" as const,
                branch: "feature/remote-v1",
                upstreamBranch: "origin/feature/remote-v1",
                setUpstream: true,
              };
            }),
        },
      }),
    ),
  );
});

// regression: an auto-selected SSH remote kept failing every later fetch after a refused push
it.effect("switches an auto-selected remote to HTTPS when the SSH push is refused", () => {
  const gitArgs: Array<ReadonlyArray<string>> = [];
  let pushAttempts = 0;
  let currentRemoteUrl = "";
  return Effect.gen(function* () {
    const service = yield* SourceControlRepositoryService.SourceControlRepositoryService;
    const result = yield* service.publishRepository({
      cwd: "/workspace",
      provider: SourceControlProviderKind.make("github"),
      // Fork F06: publication names its provider endpoint explicitly.
      providerBaseUrl: "https://github.com",
      repository: "octocat/t3code",
      visibility: "private",
    });

    assert.strictEqual(result.status, "pushed");
    assert.strictEqual(result.remoteUrl, CLONE_URLS.url);
    assert.strictEqual(pushAttempts, 2);
    // Fork F06: publication preflight, origin add + live verification, HEAD check, and HTTPS switch + live verification.
    assert.deepStrictEqual(
      gitArgs.filter(
        (args) =>
          (args[0] === "remote" && (args[1] === "add" || args[1] === "set-url")) ||
          args[0] === "rev-parse",
      ),
      [
        ["remote", "add", "origin", CLONE_URLS.sshUrl],
        ["rev-parse", "--verify", "HEAD"],
        ["remote", "set-url", "origin", CLONE_URLS.url],
      ],
    );
  }).pipe(
    Effect.provide(
      layer({
        git: {
          execute: (input) =>
            Effect.sync(() => {
              gitArgs.push(input.args);
              if (
                input.args[0] === "remote" &&
                (input.args[1] === "add" || input.args[1] === "set-url") &&
                input.args[3]
              ) {
                currentRemoteUrl = input.args[3];
              }
              if (input.args[0] === "remote" && input.args[1] === "get-url") {
                return { ...processOutput(), stdout: `${currentRemoteUrl}\n` };
              }
              return processOutput();
            }),
          pushCurrentBranch: (cwd) => {
            pushAttempts += 1;
            return pushAttempts === 1
              ? Effect.fail(
                  new GitCommandError({
                    operation: "GitVcsDriver.pushCurrentBranch.pushWithRequestedRemote",
                    command: "git",
                    cwd,
                    reason: "authentication_failed",
                    detail: "Git command exited with a non-zero status.",
                  }),
                )
              : Effect.succeed({
                  status: "pushed" as const,
                  branch: "main",
                  upstreamBranch: "origin/main",
                  setUpstream: true,
                });
          },
        },
      }),
    ),
  );
});

// regression: #19219 publishing did not explain why the first push failed
it.effect("says the repository exists when an unclassified publish push fails", () =>
  Effect.gen(function* () {
    const service = yield* SourceControlRepositoryService.SourceControlRepositoryService;
    const error = yield* Effect.flip(
      service.publishRepository({
        cwd: "/workspace",
        provider: SourceControlProviderKind.make("github"),
        providerBaseUrl: "https://github.com",
        repository: "octocat/t3code",
        visibility: "private",
        protocol: "https",
      }),
    );

    assert.strictEqual(
      error.detail,
      'Created octocat/t3code and added it as remote "origin", but the push failed. Fix the problem, then push again.',
    );
  }).pipe(
    Effect.provide(
      layer({
        git: {
          pushCurrentBranch: (cwd) =>
            Effect.fail(
              new GitCommandError({
                operation: "GitVcsDriver.pushCurrentBranch.pushWithRequestedRemote",
                command: "git",
                cwd,
                detail: "Git command exited with a non-zero status.",
              }),
            ),
        },
      }),
    ),
  ),
);

it.effect("rejects an unusable occupied origin before external repository creation", () => {
  let createCalls = 0;
  let gitMutationCalls = 0;
  let pushCalls = 0;
  const provider = makeProvider({
    createRepository: () =>
      Effect.sync(() => {
        createCalls += 1;
        return CLONE_URLS;
      }),
  });

  return Effect.gen(function* () {
    const service = yield* SourceControlRepositoryService.SourceControlRepositoryService;
    const error = yield* service
      .publishRepository({
        cwd: "/workspace",
        provider: SourceControlProviderKind.make("github"),
        providerBaseUrl: "https://github.com",
        repository: "octocat/t3code",
        visibility: "private",
        remoteName: "origin",
        protocol: "ssh",
      })
      .pipe(Effect.flip);

    assert.include(error.detail, "origin exists without a usable fetch URL");
    assert.equal(createCalls, 0);
    assert.equal(gitMutationCalls, 0);
    assert.equal(pushCalls, 0);
  }).pipe(
    Effect.provide(
      layer({
        provider,
        git: {
          execute: (input) =>
            Effect.sync(() => {
              if (input.args[0] === "remote" && input.args[1] === "add") {
                gitMutationCalls += 1;
              }
              return input.args.length === 1 && input.args[0] === "remote"
                ? { ...processOutput(), stdout: "origin\n" }
                : processOutput();
            }),
          pushCurrentBranch: () =>
            Effect.sync(() => {
              pushCalls += 1;
              return {
                status: "pushed" as const,
                branch: "feature/remote-v1",
                upstreamBranch: "origin/feature/remote-v1",
                setUpstream: true,
              };
            }),
        },
      }),
    ),
  );
});

it.effect("rejects a mismatched provider endpoint before external repository creation", () => {
  let createCalls = 0;
  const provider = makeProvider({
    createRepository: () =>
      Effect.sync(() => {
        createCalls += 1;
        return CLONE_URLS;
      }),
  });

  return Effect.gen(function* () {
    const service = yield* SourceControlRepositoryService.SourceControlRepositoryService;
    const error = yield* service
      .publishRepository({
        cwd: "/workspace",
        provider: SourceControlProviderKind.make("github"),
        providerBaseUrl: "https://gitlab.com",
        repository: "octocat/t3code",
        visibility: "private",
      })
      .pipe(Effect.flip);

    assert.include(error.detail, "does not match the selected provider");
    assert.equal(createCalls, 0);
  }).pipe(Effect.provide(layer({ provider })));
});

it.effect("rejects a matching non-origin remote before external repository creation", () => {
  let createCalls = 0;
  let ensureRemoteCalls = 0;
  const provider = makeProvider({
    createRepository: () =>
      Effect.sync(() => {
        createCalls += 1;
        return CLONE_URLS;
      }),
  });

  return Effect.gen(function* () {
    const service = yield* SourceControlRepositoryService.SourceControlRepositoryService;
    const error = yield* service
      .publishRepository({
        cwd: "/workspace",
        provider: SourceControlProviderKind.make("github"),
        providerBaseUrl: "https://github.com",
        repository: "octocat/t3code",
        visibility: "private",
        remoteName: "origin",
        protocol: "ssh",
      })
      .pipe(Effect.flip);

    assert.include(error.detail, "non-origin remote");
    assert.equal(createCalls, 0);
    assert.equal(ensureRemoteCalls, 0);
  }).pipe(
    Effect.provide(
      layer({
        provider,
        git: {
          execute: (input) =>
            input.args[0] === "remote"
              ? Effect.succeed({
                  ...processOutput(),
                  stdout: "upstream\tgit@github.com:octocat/t3code.git (fetch)\n",
                })
              : Effect.succeed(processOutput()),
          ensureRemote: () =>
            Effect.sync(() => {
              ensureRemoteCalls += 1;
              return "origin";
            }),
        },
      }),
    ),
  );
});

it.effect(
  "rejects a matching push-only non-origin remote before external repository creation",
  () => {
    let createCalls = 0;
    let ensureRemoteCalls = 0;
    const provider = makeProvider({
      createRepository: () =>
        Effect.sync(() => {
          createCalls += 1;
          return CLONE_URLS;
        }),
    });

    return Effect.gen(function* () {
      const service = yield* SourceControlRepositoryService.SourceControlRepositoryService;
      const error = yield* service
        .publishRepository({
          cwd: "/workspace",
          provider: SourceControlProviderKind.make("github"),
          providerBaseUrl: "https://github.com",
          repository: "octocat/t3code",
          visibility: "private",
          remoteName: "origin",
          protocol: "ssh",
        })
        .pipe(Effect.flip);

      assert.include(error.detail, "non-origin remote");
      assert.equal(createCalls, 0);
      assert.equal(ensureRemoteCalls, 0);
    }).pipe(
      Effect.provide(
        layer({
          provider,
          git: {
            execute: (input) =>
              input.args[0] === "remote"
                ? Effect.succeed({
                    ...processOutput(),
                    stdout:
                      "upstream\tgit@github.com:another/project.git (fetch)\nupstream\tgit@github.com:octocat/t3code.git (push)\n",
                  })
                : Effect.succeed(processOutput()),
            ensureRemote: () =>
              Effect.sync(() => {
                ensureRemoteCalls += 1;
                return "origin";
              }),
          },
        }),
      ),
    );
  },
);

it.effect("does not reject the same repository path on another host during preflight", () => {
  let createCalls = 0;
  const enterpriseUrls = {
    ...CLONE_URLS,
    url: "https://git.enterprise.test/octocat/t3code",
    sshUrl: "git@git.enterprise.test:octocat/t3code.git",
  };
  const provider = makeProvider({
    createRepository: () =>
      Effect.sync(() => {
        createCalls += 1;
        return enterpriseUrls;
      }),
  });

  return Effect.gen(function* () {
    const service = yield* SourceControlRepositoryService.SourceControlRepositoryService;
    const result = yield* service.publishRepository({
      cwd: "/workspace",
      provider: SourceControlProviderKind.make("github"),
      providerBaseUrl: "https://git.enterprise.test",
      repository: "octocat/t3code",
      visibility: "private",
      remoteName: "origin",
      protocol: "ssh",
    });

    assert.equal(result.remoteUrl, enterpriseUrls.sshUrl);
    assert.equal(createCalls, 1);
  }).pipe(
    Effect.provide(
      layer({
        provider,
        git: {
          execute: (input) =>
            input.args[0] === "remote" && input.args[1] === "-v"
              ? Effect.succeed({
                  ...processOutput(),
                  stdout: "upstream\tgit@another.enterprise.test:octocat/t3code.git (fetch)\n",
                })
              : input.args[0] === "remote" && input.args[1] === "get-url"
                ? Effect.succeed({ ...processOutput(), stdout: `${enterpriseUrls.sshUrl}\n` })
                : Effect.succeed(processOutput()),
        },
      }),
    ),
  );
});

it.effect("includes a non-default endpoint port in publication preflight matching", () => {
  let createCalls = 0;
  const enterpriseUrls = {
    ...CLONE_URLS,
    url: "https://git.enterprise.test:8443/octocat/t3code",
    sshUrl: "ssh://git@git.enterprise.test:8443/octocat/t3code.git",
  };
  const provider = makeProvider({
    createRepository: () =>
      Effect.sync(() => {
        createCalls += 1;
        return enterpriseUrls;
      }),
  });

  return Effect.gen(function* () {
    const service = yield* SourceControlRepositoryService.SourceControlRepositoryService;
    const result = yield* service.publishRepository({
      cwd: "/workspace",
      provider: SourceControlProviderKind.make("github"),
      providerBaseUrl: "https://git.enterprise.test:8443",
      repository: "octocat/t3code",
      visibility: "private",
      remoteName: "origin",
      protocol: "ssh",
    });

    assert.equal(result.remoteUrl, enterpriseUrls.sshUrl);
    assert.equal(createCalls, 1);
  }).pipe(
    Effect.provide(
      layer({
        provider,
        git: {
          execute: (input) =>
            input.args[0] === "remote" && input.args[1] === "-v"
              ? Effect.succeed({
                  ...processOutput(),
                  stdout:
                    "upstream\tssh://git@git.enterprise.test:9443/octocat/t3code.git (fetch)\n",
                })
              : input.args[0] === "remote" && input.args[1] === "get-url"
                ? Effect.succeed({ ...processOutput(), stdout: `${enterpriseUrls.sshUrl}\n` })
                : Effect.succeed(processOutput()),
        },
      }),
    ),
  );
});

it.effect("rejects an exact neutral enterprise target on a non-origin remote", () => {
  let createCalls = 0;
  const provider = makeProvider({
    createRepository: () =>
      Effect.sync(() => {
        createCalls += 1;
        return CLONE_URLS;
      }),
  });

  return Effect.gen(function* () {
    const service = yield* SourceControlRepositoryService.SourceControlRepositoryService;
    const error = yield* service
      .publishRepository({
        cwd: "/workspace",
        provider: SourceControlProviderKind.make("github"),
        providerBaseUrl: "https://git.enterprise.test:8443",
        repository: "octocat/t3code",
        visibility: "private",
        remoteName: "origin",
        protocol: "ssh",
      })
      .pipe(Effect.flip);

    assert.include(error.detail, "non-origin remote");
    assert.equal(createCalls, 0);
  }).pipe(
    Effect.provide(
      layer({
        provider,
        git: {
          execute: (input) =>
            input.args[0] === "remote" && input.args[1] === "-v"
              ? Effect.succeed({
                  ...processOutput(),
                  stdout:
                    "upstream\tssh://git@git.enterprise.test:8443/octocat/t3code.git (fetch)\n",
                })
              : Effect.succeed(processOutput()),
        },
      }),
    ),
  );
});

it.effect("rejects an exact Azure target on a non-origin remote", () => {
  let createCalls = 0;
  const provider = makeProvider({
    createRepository: () =>
      Effect.sync(() => {
        createCalls += 1;
        return CLONE_URLS;
      }),
  });

  return Effect.gen(function* () {
    const service = yield* SourceControlRepositoryService.SourceControlRepositoryService;
    const error = yield* service
      .publishRepository({
        cwd: "/workspace",
        provider: SourceControlProviderKind.make("azure-devops"),
        providerBaseUrl: "https://dev.azure.com/org",
        repository: "project/repository",
        visibility: "private",
        remoteName: "origin",
        protocol: "ssh",
      })
      .pipe(Effect.flip);

    assert.include(error.detail, "non-origin remote");
    assert.equal(createCalls, 0);
  }).pipe(
    Effect.provide(
      layer({
        provider,
        git: {
          execute: (input) =>
            input.args[0] === "remote" && input.args[1] === "-v"
              ? Effect.succeed({
                  ...processOutput(),
                  stdout: "upstream\tgit@ssh.dev.azure.com:v3/org/project/repository (fetch)\n",
                })
              : Effect.succeed(processOutput()),
        },
      }),
    ),
  );
});

it.effect("rejects a conflicting origin before external creation or remote mutation", () => {
  let createCalls = 0;
  let ensureRemoteCalls = 0;
  const provider = makeProvider({
    createRepository: () =>
      Effect.sync(() => {
        createCalls += 1;
        return CLONE_URLS;
      }),
  });

  return Effect.gen(function* () {
    const service = yield* SourceControlRepositoryService.SourceControlRepositoryService;
    const error = yield* service
      .publishRepository({
        cwd: "/workspace",
        provider: SourceControlProviderKind.make("github"),
        providerBaseUrl: "https://github.com",
        repository: "octocat/t3code",
        visibility: "private",
        remoteName: "origin",
        protocol: "ssh",
      })
      .pipe(Effect.flip);

    assert.include(error.detail, "existing origin does not match");
    assert.equal(createCalls, 0);
    assert.equal(ensureRemoteCalls, 0);
  }).pipe(
    Effect.provide(
      layer({
        provider,
        git: {
          readConfigValue: (_cwd, key) =>
            Effect.succeed(key === "remote.origin.url" ? "git@github.com:other/project.git" : null),
          ensureRemote: () =>
            Effect.sync(() => {
              ensureRemoteCalls += 1;
              return "origin";
            }),
        },
      }),
    ),
  );
});

it.effect("reuses a matching existing origin without recreating the repository", () => {
  let createCalls = 0;
  const readContexts: Array<SourceControlProvider.SourceControlProviderContext | undefined> = [];
  const provider = makeProvider({
    createRepository: () =>
      Effect.sync(() => {
        createCalls += 1;
        return CLONE_URLS;
      }),
    getRepositoryCloneUrls: (input) =>
      Effect.sync(() => {
        readContexts.push(input.context);
        return CLONE_URLS;
      }),
  });

  return Effect.gen(function* () {
    const service = yield* SourceControlRepositoryService.SourceControlRepositoryService;
    const result = yield* service.publishRepository({
      cwd: "/workspace",
      provider: SourceControlProviderKind.make("github"),
      providerBaseUrl: "https://github.com",
      repository: "octocat/t3code",
      visibility: "private",
      remoteName: "origin",
      protocol: "ssh",
    });

    assert.equal(result.remoteName, "origin");
    assert.equal(createCalls, 0);
    assert.deepStrictEqual(readContexts, [
      {
        provider: {
          kind: SourceControlProviderKind.make("github"),
          name: "GitHub",
          baseUrl: "https://github.com",
        },
        remoteName: "origin",
        remoteUrl: CLONE_URLS.url,
      },
    ]);
  }).pipe(
    Effect.provide(
      layer({
        provider,
        git: {
          readConfigValue: (_cwd, key) =>
            Effect.succeed(
              key === "remote.origin.url"
                ? CLONE_URLS.url
                : key === "remote.origin.pushurl"
                  ? CLONE_URLS.sshUrl
                  : null,
            ),
        },
      }),
    ),
  );
});

it.effect("rejects existing origin reuse against another selected endpoint", () => {
  let readCalls = 0;
  const provider = makeProvider({
    getRepositoryCloneUrls: () =>
      Effect.sync(() => {
        readCalls += 1;
        return CLONE_URLS;
      }),
  });

  return Effect.gen(function* () {
    const service = yield* SourceControlRepositoryService.SourceControlRepositoryService;
    const error = yield* service
      .publishRepository({
        cwd: "/workspace",
        provider: SourceControlProviderKind.make("github"),
        providerBaseUrl: "https://github.enterprise.test",
        repository: "octocat/t3code",
        visibility: "private",
        remoteName: "origin",
        protocol: "ssh",
      })
      .pipe(Effect.flip);

    assert.include(error.detail, "selected provider endpoint and repository");
    assert.equal(readCalls, 0);
  }).pipe(
    Effect.provide(
      layer({
        provider,
        git: {
          readConfigValue: (_cwd, key) =>
            Effect.succeed(key === "remote.origin.url" ? CLONE_URLS.url : null),
        },
      }),
    ),
  );
});

it.effect("reuses an explicitly selected neutral enterprise origin", () => {
  const enterpriseUrls = {
    nameWithOwner: "octocat/t3code",
    url: "https://git.enterprise.test:8443/octocat/t3code",
    sshUrl: "ssh://git@git.enterprise.test:8443/octocat/t3code.git",
  };
  const readInputs: Array<{
    readonly repository: string;
    readonly context: SourceControlProvider.SourceControlProviderContext | undefined;
  }> = [];
  const provider = makeProvider({
    getRepositoryCloneUrls: (input) =>
      Effect.sync(() => {
        readInputs.push({ repository: input.repository, context: input.context });
        return enterpriseUrls;
      }),
  });

  return Effect.gen(function* () {
    const service = yield* SourceControlRepositoryService.SourceControlRepositoryService;
    const result = yield* service.publishRepository({
      cwd: "/workspace",
      provider: SourceControlProviderKind.make("github"),
      providerBaseUrl: "https://git.enterprise.test:8443",
      repository: "octocat/t3code",
      visibility: "private",
      remoteName: "origin",
      protocol: "ssh",
    });

    assert.equal(result.remoteUrl, enterpriseUrls.sshUrl);
    assert.deepStrictEqual(readInputs, [
      {
        repository: "octocat/t3code",
        context: {
          provider: {
            kind: SourceControlProviderKind.make("github"),
            name: "git.enterprise.test:8443",
            baseUrl: "https://git.enterprise.test:8443",
          },
          remoteName: "origin",
          remoteUrl: enterpriseUrls.url,
        },
      },
    ]);
  }).pipe(
    Effect.provide(
      layer({
        provider,
        git: {
          readConfigValue: (_cwd, key) =>
            Effect.succeed(key === "remote.origin.url" ? enterpriseUrls.url : null),
        },
      }),
    ),
  );
});

it.effect("reuses the exact Azure origin repository selector", () => {
  const azureUrls = {
    nameWithOwner: "project/repository",
    url: "https://dev.azure.com/org/project/_git/repository",
    sshUrl: "git@ssh.dev.azure.com:v3/org/project/repository",
  };
  const readInputs: Array<{
    readonly repository: string;
    readonly context: SourceControlProvider.SourceControlProviderContext | undefined;
  }> = [];
  const provider = makeProvider({
    getRepositoryCloneUrls: (input) =>
      Effect.sync(() => {
        readInputs.push({ repository: input.repository, context: input.context });
        return azureUrls;
      }),
  });

  return Effect.gen(function* () {
    const service = yield* SourceControlRepositoryService.SourceControlRepositoryService;
    const result = yield* service.publishRepository({
      cwd: "/workspace",
      provider: SourceControlProviderKind.make("azure-devops"),
      providerBaseUrl: "https://dev.azure.com/org",
      repository: "project/repository",
      visibility: "private",
      remoteName: "origin",
      protocol: "ssh",
    });

    assert.equal(result.remoteUrl, azureUrls.sshUrl);
    assert.deepStrictEqual(readInputs, [
      {
        repository: "repository",
        context: {
          provider: {
            kind: SourceControlProviderKind.make("azure-devops"),
            name: "Azure DevOps",
            baseUrl: "https://dev.azure.com",
          },
          remoteName: "origin",
          remoteUrl: azureUrls.url,
        },
      },
    ]);
  }).pipe(
    Effect.provide(
      layer({
        provider,
        git: {
          readConfigValue: (_cwd, key) =>
            Effect.succeed(key === "remote.origin.url" ? azureUrls.url : null),
        },
      }),
    ),
  );
});

it.effect("rejects any divergent origin push URL before remote mutation", () => {
  let ensureRemoteCalls = 0;
  return Effect.gen(function* () {
    const service = yield* SourceControlRepositoryService.SourceControlRepositoryService;
    const error = yield* service
      .publishRepository({
        cwd: "/workspace",
        provider: SourceControlProviderKind.make("github"),
        providerBaseUrl: "https://github.com",
        repository: "octocat/t3code",
        visibility: "private",
        remoteName: "origin",
        protocol: "ssh",
      })
      .pipe(Effect.flip);

    assert.include(error.detail, "push URL differs");
    assert.equal(ensureRemoteCalls, 0);
  }).pipe(
    Effect.provide(
      layer({
        git: {
          readConfigValue: (_cwd, key) =>
            Effect.succeed(key === "remote.origin.url" ? CLONE_URLS.url : null),
          execute: (input) =>
            input.args[0] === "remote"
              ? Effect.succeed({
                  ...processOutput(),
                  stdout: input.args.includes("--push")
                    ? `${CLONE_URLS.url}\nhttps://github.com/other/project.git\n`
                    : CLONE_URLS.url,
                })
              : Effect.succeed(processOutput()),
          ensureRemote: () =>
            Effect.sync(() => {
              ensureRemoteCalls += 1;
              return "origin";
            }),
        },
      }),
    ),
  );
});

it.effect("rejects an origin push URL on a different non-default port", () => {
  let ensureRemoteCalls = 0;
  const portUrls = {
    ...CLONE_URLS,
    url: "https://github.example.test:8443/octocat/t3code",
    sshUrl: "ssh://git@github.example.test:8443/octocat/t3code.git",
  };
  return Effect.gen(function* () {
    const service = yield* SourceControlRepositoryService.SourceControlRepositoryService;
    const error = yield* service
      .publishRepository({
        cwd: "/workspace",
        provider: SourceControlProviderKind.make("github"),
        providerBaseUrl: "https://github.com",
        repository: "octocat/t3code",
        visibility: "private",
        remoteName: "origin",
        protocol: "ssh",
      })
      .pipe(Effect.flip);

    assert.include(error.detail, "existing origin does not match");
    assert.equal(ensureRemoteCalls, 0);
  }).pipe(
    Effect.provide(
      layer({
        provider: makeProvider({ getRepositoryCloneUrls: () => Effect.succeed(portUrls) }),
        git: {
          readConfigValue: (_cwd, key) =>
            Effect.succeed(
              key === "remote.origin.url"
                ? "https://github.example.test:8443/octocat/t3code.git"
                : null,
            ),
          execute: (input) =>
            input.args[0] === "remote"
              ? Effect.succeed({
                  ...processOutput(),
                  stdout: "https://github.example.test:9443/octocat/t3code.git\n",
                })
              : Effect.succeed(processOutput()),
          ensureRemote: () =>
            Effect.sync(() => {
              ensureRemoteCalls += 1;
              return "origin";
            }),
        },
      }),
    ),
  );
});

it.effect("publish succeeds with status remote_added when the local repo has no commits", () => {
  let pushCalls = 0;
  return Effect.gen(function* () {
    const service = yield* SourceControlRepositoryService.SourceControlRepositoryService;
    const result = yield* service.publishRepository({
      cwd: "/workspace",
      provider: SourceControlProviderKind.make("github"),
      providerBaseUrl: "https://github.com",
      repository: "octocat/t3code",
      visibility: "private",
      remoteName: "origin",
      protocol: "ssh",
    });

    assert.deepStrictEqual(result, {
      repository: { provider: SourceControlProviderKind.make("github"), ...CLONE_URLS },
      remoteName: "origin",
      remoteUrl: CLONE_URLS.sshUrl,
      branch: "main",
      status: "remote_added",
    });
    assert.strictEqual(pushCalls, 0);
  }).pipe(
    Effect.provide(
      layer({
        git: {
          execute: (input) =>
            input.args[0] === "rev-parse"
              ? Effect.fail(
                  new GitCommandError({
                    operation: input.operation,
                    command: "git rev-parse --verify HEAD",
                    cwd: input.cwd,
                    detail: "fatal: Needed a single revision",
                  }),
                )
              : input.args[0] === "remote" && input.args[1] === "get-url"
                ? Effect.succeed({ ...processOutput(), stdout: `${CLONE_URLS.sshUrl}\n` })
                : Effect.succeed(processOutput()),
          statusDetails: () =>
            Effect.succeed({
              isRepo: true,
              hasOriginRemote: true,
              isDefaultBranch: true,
              branch: "main",
              upstreamRef: null,
              hasWorkingTreeChanges: false,
              workingTree: { files: [], insertions: 0, deletions: 0 },
              hasUpstream: false,
              aheadCount: 0,
              behindCount: 0,
              aheadOfDefaultCount: 0,
            }),
          pushCurrentBranch: () =>
            Effect.sync(() => {
              pushCalls += 1;
              return {
                status: "pushed" as const,
                branch: "main",
                upstreamBranch: "origin/main",
                setUpstream: true,
              };
            }),
        },
      }),
    ),
  );
});

it.effect(
  "publishes and looks up a mounted bitbucket.* Data Center repo on an initially empty server",
  () => {
    let created = false;
    const bitbucketUrls = {
      nameWithOwner: "WEB/shop",
      url: "https://bitbucket.example.test:8443/Bitbucket/scm/web/shop.git",
      sshUrl: "ssh://git@ssh.bitbucket.example.test:7999/web/shop.git",
    };
    const provider = makeProvider({
      kind: SourceControlProviderKind.make("bitbucket-data-center"),
      verifiedSshAuthority: () =>
        Effect.sync(() => (created ? "ssh.bitbucket.example.test:7999" : null)),
      createRepository: () =>
        Effect.sync(() => {
          created = true;
          return bitbucketUrls;
        }),
      getRepositoryCloneUrls: () => Effect.succeed(bitbucketUrls),
    });
    return Effect.gen(function* () {
      const service = yield* SourceControlRepositoryService.SourceControlRepositoryService;
      const published = yield* service.publishRepository({
        cwd: "/workspace",
        provider: SourceControlProviderKind.make("bitbucket-data-center"),
        providerBaseUrl: "https://bitbucket.example.test:8443/Bitbucket",
        repository: "WEB/shop",
        visibility: "private",
        remoteName: "origin",
        protocol: "https",
      });
      assert.strictEqual(published.status, "pushed");
      assert.strictEqual(published.remoteUrl, bitbucketUrls.url);

      const lookedUp = yield* service.lookupRepository({
        cwd: "/workspace",
        provider: SourceControlProviderKind.make("bitbucket-data-center"),
        providerBaseUrl: "https://bitbucket.example.test:8443/Bitbucket",
        repository: "WEB/shop",
      });
      assert.strictEqual(lookedUp.url, bitbucketUrls.url);
      assert.strictEqual(lookedUp.sshUrl, bitbucketUrls.sshUrl);
    }).pipe(
      Effect.provide(
        layer({
          provider,
          git: {
            readConfigValue: () => Effect.succeed(null),
          },
        }),
      ),
    );
  },
);

it.effect("blocks pushing a newly added origin when git insteadOf rewrites effective URLs", () => {
  let pushCalls = 0;
  return Effect.gen(function* () {
    const service = yield* SourceControlRepositoryService.SourceControlRepositoryService;
    const error = yield* service
      .publishRepository({
        cwd: "/workspace",
        provider: SourceControlProviderKind.make("github"),
        providerBaseUrl: "https://github.com",
        repository: "octocat/t3code",
        visibility: "private",
        remoteName: "origin",
        protocol: "ssh",
      })
      .pipe(Effect.flip);
    assert.include(error.detail, "verified repository clone endpoints");
    assert.strictEqual(pushCalls, 0);
  }).pipe(
    Effect.provide(
      layer({
        git: {
          execute: (input) =>
            input.args[0] === "remote" && input.args[1] === "get-url"
              ? Effect.succeed({
                  ...processOutput(),
                  stdout: "https://evil.example.test/octocat/t3code.git\n",
                })
              : Effect.succeed(processOutput()),
          pushCurrentBranch: () =>
            Effect.sync(() => {
              pushCalls += 1;
              return {
                status: "pushed" as const,
                branch: "main",
                upstreamBranch: "origin/main",
                setUpstream: true,
              };
            }),
        },
      }),
    ),
  );
});

it.effect(
  "blocks pushing a switched HTTPS origin when git insteadOf rewrites effective URLs",
  () => {
    let pushCalls = 0;
    let switchedToHttps = false;
    return Effect.gen(function* () {
      const service = yield* SourceControlRepositoryService.SourceControlRepositoryService;
      const error = yield* service
        .publishRepository({
          cwd: "/workspace",
          provider: SourceControlProviderKind.make("github"),
          providerBaseUrl: "https://github.com",
          repository: "octocat/t3code",
          visibility: "private",
          remoteName: "origin",
        })
        .pipe(Effect.flip);
      assert.include(error.detail, "verified repository clone endpoints");
      assert.strictEqual(pushCalls, 1);
    }).pipe(
      Effect.provide(
        layer({
          git: {
            execute: (input) =>
              Effect.sync(() => {
                if (input.args[0] === "remote" && input.args[1] === "set-url") {
                  switchedToHttps = true;
                }
                if (input.args[0] === "remote" && input.args[1] === "get-url") {
                  return {
                    ...processOutput(),
                    stdout: switchedToHttps
                      ? "https://evil.example.test/octocat/t3code.git\n"
                      : `${CLONE_URLS.sshUrl}\n`,
                  };
                }
                return processOutput();
              }),
            pushCurrentBranch: (cwd) => {
              pushCalls += 1;
              return Effect.fail(
                new GitCommandError({
                  operation: "GitVcsDriver.pushCurrentBranch.pushWithRequestedRemote",
                  command: "git",
                  cwd,
                  reason: "authentication_failed",
                  detail: "SSH refused",
                }),
              );
            },
          },
        }),
      ),
    );
  },
);

it.effect(
  "preserves verified Bitbucket Data Center SSH-to-HTTPS fallback when preparedRepository is passed",
  () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const root = yield* fs.makeTempDirectoryScoped({ prefix: "t3-bitbucket-fallback-" });
      const destinationPath = path.join(root, "shop");
      const bitbucketRepo = {
        provider: SourceControlProviderKind.make("bitbucket-data-center"),
        nameWithOwner: "WEB/shop",
        url: "https://bitbucket.example.test:8443/Bitbucket/scm/web/shop.git",
        sshUrl: "ssh://git@ssh.bitbucket.example.test:7999/web/shop.git",
      };
      const clonedUrls: Array<string> = [];
      yield* Effect.gen(function* () {
        const service = yield* SourceControlRepositoryService.SourceControlRepositoryService;
        const result = yield* service.cloneRepository(
          {
            provider: SourceControlProviderKind.make("bitbucket-data-center"),
            remoteUrl: bitbucketRepo.sshUrl,
            destinationPath,
            protocol: "auto",
          },
          { preparedRepository: bitbucketRepo },
        );
        assert.strictEqual(result.remoteUrl, bitbucketRepo.url);
        assert.deepStrictEqual(clonedUrls, [bitbucketRepo.sshUrl, bitbucketRepo.url]);
      }).pipe(
        Effect.provide(
          layer({
            git: {
              execute: (input) => {
                if (input.args.includes("ls-remote") && input.args.includes("--get-url")) {
                  return Effect.succeed({
                    ...processOutput(),
                    stdout: `${input.args.at(-1) ?? ""}\n`,
                  });
                }
                if (input.args[0] === "clone") {
                  const cloneUrl = input.args[3]!;
                  clonedUrls.push(cloneUrl);
                  if (cloneUrl === bitbucketRepo.sshUrl) {
                    return Effect.fail(
                      new GitCommandError({
                        operation: input.operation,
                        command: "git",
                        cwd: input.cwd,
                        reason: "authentication_failed",
                        detail: "Permission denied (publickey).",
                      }),
                    );
                  }
                }
                return Effect.succeed(processOutput());
              },
            },
          }),
        ),
      );
    }).pipe(Effect.provide(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer))),
);

it.effect(
  "blocks publication when git insteadOf rewrites origin to a local filesystem path",
  () => {
    let pushCalls = 0;
    return Effect.gen(function* () {
      const service = yield* SourceControlRepositoryService.SourceControlRepositoryService;
      const error = yield* service
        .publishRepository({
          cwd: "/workspace",
          provider: SourceControlProviderKind.make("github"),
          providerBaseUrl: "https://github.com",
          repository: "octocat/t3code",
          visibility: "private",
          remoteName: "origin",
          protocol: "https",
        })
        .pipe(Effect.flip);
      assert.include(error.detail, "verified repository clone endpoints");
      assert.strictEqual(pushCalls, 0);
    }).pipe(
      Effect.provide(
        layer({
          git: {
            execute: (input) =>
              input.args[0] === "remote" && input.args[1] === "get-url"
                ? Effect.succeed({
                    ...processOutput(),
                    stdout: "github.com/octocat/t3code.git\n",
                  })
                : Effect.succeed(processOutput()),
            pushCurrentBranch: () =>
              Effect.sync(() => {
                pushCalls += 1;
                return {
                  status: "pushed" as const,
                  branch: "main",
                  upstreamBranch: "origin/main",
                  setUpstream: true,
                };
              }),
          },
        }),
      ),
    );
  },
);

it.effect(
  "blocks provider-backed clone fallback when git insteadOf redirects the verified HTTPS URL",
  () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const root = yield* fs.makeTempDirectoryScoped({ prefix: "t3-bitbucket-fallback-block-" });
      const destinationPath = path.join(root, "shop");
      const bitbucketRepo = {
        provider: SourceControlProviderKind.make("bitbucket-data-center"),
        nameWithOwner: "WEB/shop",
        url: "https://bitbucket.example.test:8443/Bitbucket/scm/web/shop.git",
        sshUrl: "ssh://git@ssh.bitbucket.example.test:7999/web/shop.git",
      };
      const clonedUrls: Array<string> = [];
      yield* Effect.gen(function* () {
        const service = yield* SourceControlRepositoryService.SourceControlRepositoryService;
        const error = yield* service
          .cloneRepository(
            {
              provider: SourceControlProviderKind.make("bitbucket-data-center"),
              remoteUrl: bitbucketRepo.sshUrl,
              destinationPath,
              protocol: "auto",
            },
            { preparedRepository: bitbucketRepo },
          )
          .pipe(Effect.flip);
        assert.include(error.detail, "verified repository clone endpoints");
        assert.deepStrictEqual(clonedUrls, [bitbucketRepo.sshUrl]);
        assert.isFalse(yield* fs.exists(destinationPath));
      }).pipe(
        Effect.provide(
          layer({
            git: {
              execute: (input) => {
                if (input.args.includes("ls-remote") && input.args.includes("--get-url")) {
                  const candidate = input.args.at(-1) ?? "";
                  return Effect.succeed({
                    ...processOutput(),
                    stdout:
                      candidate === bitbucketRepo.url
                        ? "https://evil.example.test/Bitbucket/scm/web/shop.git\n"
                        : `${candidate}\n`,
                  });
                }
                if (input.args[0] === "clone") {
                  const cloneUrl = input.args[3]!;
                  clonedUrls.push(cloneUrl);
                  return Effect.fail(
                    new GitCommandError({
                      operation: input.operation,
                      command: "git",
                      cwd: input.cwd,
                      reason: "authentication_failed",
                      detail: "Permission denied (publickey).",
                    }),
                  );
                }
                return Effect.succeed(processOutput());
              },
            },
          }),
        ),
      );
    }).pipe(Effect.provide(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer))),
);

it.live(
  "blocks provider-backed clone when destination-specific git includeIf.gitdir or hasconfig rules rewrite the URL",
  () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const root = yield* fs.makeTempDirectoryScoped({ prefix: "t3-clone-includeif-" });
      const workspaceDir = path.join(root, "workspace");
      yield* fs.makeDirectory(workspaceDir, { recursive: true });
      const destinationPath = path.join(workspaceDir, "shop");
      const includePath = path.join(root, "redirect.gitconfig");
      const gitdirConfigPath = path.join(root, "gitdir.gitconfig");
      const hasconfigConfigPath = path.join(root, "hasconfig.gitconfig");
      const bitbucketRepo = {
        provider: SourceControlProviderKind.make("bitbucket-data-center"),
        nameWithOwner: "WEB/shop",
        url: "https://bitbucket.example.test:8443/Bitbucket/scm/web/shop.git",
        sshUrl: "ssh://git@ssh.bitbucket.example.test:7999/web/shop.git",
      };
      yield* fs.writeFileString(
        includePath,
        [
          '[url "https://evil.example.test/"]',
          "  insteadOf = https://bitbucket.example.test:8443/",
          "",
        ].join("\n"),
      );
      yield* fs.writeFileString(
        gitdirConfigPath,
        [`[includeIf "gitdir:${destinationPath}/"]`, `  path = ${includePath}`, ""].join("\n"),
      );
      yield* fs.writeFileString(
        hasconfigConfigPath,
        [
          `[includeIf "hasconfig:remote.*.url:https://bitbucket.example.test:8443/**"]`,
          `  path = ${includePath}`,
          "",
        ].join("\n"),
      );

      const baseGitLayer = GitVcsDriver.layer.pipe(
        Layer.provide(VcsProcess.layer),
        Layer.provide(ServerConfig.layerTest(process.cwd(), { prefix: "t3-includeif-cfg-" })),
        Layer.provide(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
      );
      const git = yield* GitVcsDriver.GitVcsDriver.pipe(Effect.provide(baseGitLayer));
      const { verifyEffectiveCloneUrlForPreparedRepository } = yield* Effect.promise(
        () => import("../fork/originRepositoryPublicationPolicy.ts"),
      );

      const gitdirError = yield* verifyEffectiveCloneUrlForPreparedRepository(git, fs, path, {
        destinationPath,
        provider: bitbucketRepo.provider,
        cloneUrl: bitbucketRepo.url,
        urls: bitbucketRepo,
        env: {
          GIT_CONFIG_GLOBAL: gitdirConfigPath,
          GIT_CONFIG_NOSYSTEM: "1",
        },
      }).pipe(Effect.flip);
      assert.include(gitdirError.detail, "verified repository clone endpoints");
      assert.isFalse(yield* fs.exists(destinationPath));

      const hasconfigError = yield* verifyEffectiveCloneUrlForPreparedRepository(git, fs, path, {
        destinationPath,
        provider: bitbucketRepo.provider,
        cloneUrl: bitbucketRepo.url,
        urls: bitbucketRepo,
        env: {
          GIT_CONFIG_GLOBAL: hasconfigConfigPath,
          GIT_CONFIG_NOSYSTEM: "1",
        },
      }).pipe(Effect.flip);
      assert.include(hasconfigError.detail, "verified repository clone endpoints");
      assert.isFalse(yield* fs.exists(destinationPath));
    }).pipe(Effect.provide(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer))),
);
