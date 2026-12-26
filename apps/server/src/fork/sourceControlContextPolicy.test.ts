import { SourceControlProviderKind } from "@t3tools/contracts/sourceControl";
import { originForgejoChangeRequestNumber } from "@t3tools/source-control-core/server/fork/originHostedProviderPolicy";
import { describe, expect, it } from "@effect/vitest";

import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import * as SourceControlProvider from "@t3tools/source-control-core/server/SourceControlProvider";
import * as VcsProcess from "../vcs/VcsProcess.ts";
import * as OriginRepositoryMutationAuthority from "./OriginRepositoryMutationAuthority.ts";
import { OriginRepositoryMutationAuthorityError } from "./OriginRepositoryMutationAuthority.ts";
import {
  originAdmitsThreadPullRequest,
  originPullRequestRepository,
  pickOriginSourceControlContext,
  bindOriginProviderContext,
} from "./sourceControlContextPolicy.ts";

describe("sourceControlContextPolicy", () => {
  it("keeps Forgejo pull request selectors within the exact origin", () => {
    const context = {
      provider: {
        kind: SourceControlProviderKind.make("forgejo"),
        name: "Forgejo",
        baseUrl: "https://forge.example:8443",
      },
      remoteName: "origin",
      remoteUrl: "https://forge.example:8443/owner/repo.git",
    };
    expect(originForgejoChangeRequestNumber(context, "7")).toBe("7");
    expect(originForgejoChangeRequestNumber(context, "#7")).toBe("7");
    expect(
      originForgejoChangeRequestNumber(context, "https://forge.example:8443/owner/repo/pulls/7"),
    ).toBe("7");
    expect(
      originForgejoChangeRequestNumber(
        context,
        "https://forge.example:8443/owner/repo/pulls/7/files?w=1#diff",
      ),
    ).toBe("7");
    expect(
      originForgejoChangeRequestNumber(
        { ...context, remoteUrl: "https://forge.example:8443/git/owner/repo.git" },
        "https://forge.example:8443/git/owner/repo/pulls/7/commits",
      ),
    ).toBe("7");
    for (const reference of [
      "https://forge.example:8443/owner/other/pulls/7",
      "https://other.example:8443/owner/repo/pulls/7",
      "https://forge.example/owner/repo/pulls/7",
      "https://forge.example:8443/owner/repo/pulls/not-a-number",
    ]) {
      expect(originForgejoChangeRequestNumber(context, reference)).toBeNull();
    }
    expect(
      originForgejoChangeRequestNumber({ ...context, remoteName: "upstream" }, "7"),
    ).toBeNull();
    expect(originForgejoChangeRequestNumber(undefined, "7")).toBeNull();
  });

  it("selects a supported exact origin", () => {
    expect(
      pickOriginSourceControlContext([
        { name: "upstream", url: "https://github.com/upstream/project.git" },
        { name: "origin", url: "git@github.com:fork/project.git" },
      ]),
    ).toMatchObject({
      provider: { kind: SourceControlProviderKind.make("github") },
      remoteName: "origin",
      remoteUrl: "git@github.com:fork/project.git",
    });
  });

  it("fails closed without a supported exact origin", () => {
    expect(
      pickOriginSourceControlContext([
        { name: "upstream", url: "https://github.com/upstream/project.git" },
      ]),
    ).toBeNull();
    expect(
      pickOriginSourceControlContext([{ name: "origin", url: "file:///srv/git/project.git" }]),
    ).toBeNull();
  });
});

it.effect(
  "replacement registry binding refuses mutation before provider calls and pins context",
  () =>
    Effect.gen(function* () {
      const context = pickOriginSourceControlContext([
        { name: "origin", url: "https://github.example.test:8443/acme/web.git" },
      ])!;
      let providerCalls = 0;
      let authorized = false;
      const provider = SourceControlProvider.SourceControlProvider.of({
        kind: SourceControlProviderKind.make("github"),
        createChangeRequest: (input) =>
          Effect.sync(() => {
            providerCalls += 1;
            expect(input.context).toEqual(context);
          }),
        listChangeRequests: () => Effect.die("unused"),
        getChangeRequest: () => Effect.die("unused"),
        getRepositoryCloneUrls: () => Effect.die("unused"),
        createRepository: () => Effect.die("unused"),
        getDefaultBranch: () => Effect.die("unused"),
        checkoutChangeRequest: () => Effect.die("unused"),
      });
      const bound = bindOriginProviderContext(provider, context, {
        authorize: () =>
          authorized
            ? Effect.void
            : Effect.fail(
                new OriginRepositoryMutationAuthorityError({
                  reason: "origin-changed",
                  detail: "Origin changed",
                }),
              ),
      });
      const input = {
        cwd: "/replacement",
        baseRefName: "main",
        headSelector: "feature",
        title: "Change",
        bodyFile: "/tmp/body",
        context: { ...context, remoteName: "upstream" },
      };
      yield* bound.createChangeRequest(input).pipe(Effect.flip);
      expect(providerCalls).toBe(0);
      authorized = true;
      yield* bound.createChangeRequest(input);
      expect(providerCalls).toBe(1);
    }),
);

it.effect("binding authorizes an Azure SSH origin through the live origin authority", () =>
  Effect.gen(function* () {
    const remoteUrl = "git@ssh.dev.azure.com:v3/acme/platform/web";
    const context = pickOriginSourceControlContext([{ name: "origin", url: remoteUrl }])!;
    const authority = yield* OriginRepositoryMutationAuthority.make.pipe(
      Effect.provide(
        Layer.mock(VcsProcess.VcsProcess)({
          run: (input) =>
            Effect.succeed({
              exitCode: ChildProcessSpawner.ExitCode(0),
              stdout: input.args[0] === "remote" ? `${remoteUrl}\n` : "",
              stderr: "",
              stdoutTruncated: false,
              stderrTruncated: false,
              stdoutInvalidUtf8: false,
              stderrInvalidUtf8: false,
            }),
        }),
      ),
    );
    let created = 0;
    const provider = SourceControlProvider.SourceControlProvider.of({
      kind: SourceControlProviderKind.make("azure-devops"),
      createChangeRequest: () =>
        Effect.sync(() => {
          created += 1;
        }),
      listChangeRequests: () => Effect.die("unused"),
      getChangeRequest: () => Effect.die("unused"),
      getRepositoryCloneUrls: () => Effect.die("unused"),
      createRepository: () => Effect.die("unused"),
      getDefaultBranch: () => Effect.die("unused"),
      checkoutChangeRequest: () => Effect.die("unused"),
    });
    yield* bindOriginProviderContext(provider, context, authority).createChangeRequest({
      cwd: "/workspace",
      baseRefName: "main",
      headSelector: "feature",
      title: "Change",
      bodyFile: "/tmp/body",
    });
    expect(created).toBe(1);
  }),
);

describe("originAdmitsThreadPullRequest", () => {
  const identity = (remoteUrl: string, provider: string) => ({
    canonicalKey: "synthetic",
    locator: { source: "git-remote" as const, remoteName: "origin", remoteUrl },
    provider: SourceControlProviderKind.make(provider),
  });

  it("admits only the exact origin repository, port and number", () => {
    const github = identity("git@github.com:team/repo.git", "github");
    expect(
      originAdmitsThreadPullRequest(github, {
        url: "https://github.com/team/repo/pull/12",
        number: 12,
      }),
    ).toBe(true);
    for (const target of [
      { url: "https://github.com/other/repo/pull/12", number: 12 },
      { url: "https://github.com/team/repo/pull/12", number: 13 },
      { url: "https://github.example.test/team/repo/pull/12", number: 12 },
      { url: "https://git.cafe/team/repo/pull/12", number: 12 },
      { url: "not a url", number: 12 },
    ]) {
      expect(originAdmitsThreadPullRequest(github, target)).toBe(false);
    }
    const ported = identity("https://gitlab.example.test:8443/team/repo.git", "gitlab");
    expect(
      originAdmitsThreadPullRequest(ported, {
        url: "https://gitlab.example.test:8443/team/repo/-/merge_requests/3",
        number: 3,
      }),
    ).toBe(true);
    expect(
      originAdmitsThreadPullRequest(ported, {
        url: "https://gitlab.example.test:9443/team/repo/-/merge_requests/3",
        number: 3,
      }),
    ).toBe(false);
  });

  it("admits Bitbucket Data Center HTTP /scm/ and SSH origins while isolating mounts and ports", () => {
    const httpMounted = {
      ...identity("https://git.example.test:8443/bb1/scm/web/shop.git", "bitbucket-data-center"),
      canonicalKey: "git.example.test/web/shop",
    };
    expect(originPullRequestRepository(httpMounted)).toBe("WEB/shop");
    expect(
      originAdmitsThreadPullRequest(httpMounted, {
        url: "https://git.example.test:8443/bb1/projects/WEB/repos/shop/pull-requests/7",
        number: 7,
      }),
    ).toBe(true);
    for (const target of [
      {
        url: "https://git.example.test:8443/bb2/projects/WEB/repos/shop/pull-requests/7",
        number: 7,
      },
      {
        url: "https://git.example.test:8443/projects/WEB/repos/shop/pull-requests/7",
        number: 7,
      },
      {
        url: "https://git.example.test:9443/bb1/projects/WEB/repos/shop/pull-requests/7",
        number: 7,
      },
      {
        url: "https://git.example.test/bb1/projects/WEB/repos/shop/pull-requests/7",
        number: 7,
      },
      {
        url: "https://git.example.test:8443/bb1/projects/WEB/repos/other/pull-requests/7",
        number: 7,
      },
      {
        url: "https://other.example.test:8443/bb1/projects/WEB/repos/shop/pull-requests/7",
        number: 7,
      },
    ]) {
      expect(originAdmitsThreadPullRequest(httpMounted, target)).toBe(false);
    }

    const httpRoot = {
      ...identity("https://git.example.test/scm/web/shop.git", "bitbucket-data-center"),
      canonicalKey: "git.example.test/web/shop",
    };
    expect(
      originAdmitsThreadPullRequest(httpRoot, {
        url: "https://git.example.test/projects/WEB/repos/shop/pull-requests/7",
        number: 7,
      }),
    ).toBe(true);
    expect(
      originAdmitsThreadPullRequest(httpRoot, {
        url: "https://git.example.test/bb1/projects/WEB/repos/shop/pull-requests/7",
        number: 7,
      }),
    ).toBe(false);

    const sshPortedUnrefined = {
      ...identity("ssh://git@git.example.test:7999/web/shop.git", "bitbucket-data-center"),
      canonicalKey: "git.example.test/web/shop",
    };
    // Unverified explicit SSH port without a refined webUrl must fail closed.
    expect(
      originAdmitsThreadPullRequest(sshPortedUnrefined, {
        url: "https://git.example.test/projects/WEB/repos/shop/pull-requests/7",
        number: 7,
      }),
    ).toBe(false);

    const sshDefaultPort = {
      ...identity("git@git.example.test:web/shop.git", "bitbucket-data-center"),
      canonicalKey: "git.example.test/web/shop",
    };
    expect(
      originAdmitsThreadPullRequest(sshDefaultPort, {
        url: "https://git.example.test/projects/WEB/repos/shop/pull-requests/7",
        number: 7,
      }),
    ).toBe(true);
    expect(
      originAdmitsThreadPullRequest(sshDefaultPort, {
        url: "https://git.example.test/bb1/projects/WEB/repos/shop/pull-requests/7",
        number: 7,
      }),
    ).toBe(false);
    expect(
      originAdmitsThreadPullRequest(sshDefaultPort, {
        url: "https://git.example.test:8443/projects/WEB/repos/shop/pull-requests/7",
        number: 7,
      }),
    ).toBe(false);

    const sshMountedRefined = {
      ...sshPortedUnrefined,
      webUrl: "https://git.example.test:8443/bb1/projects/WEB/repos/shop",
    };
    expect(
      originAdmitsThreadPullRequest(sshMountedRefined, {
        url: "https://git.example.test:8443/bb1/projects/WEB/repos/shop/pull-requests/7",
        number: 7,
      }),
    ).toBe(true);
    expect(
      originAdmitsThreadPullRequest(sshMountedRefined, {
        url: "https://git.example.test:8443/bb2/projects/WEB/repos/shop/pull-requests/7",
        number: 7,
      }),
    ).toBe(false);

    // Verified separate SSH hostname and case-sensitive mount path.
    const sshSeparateHostRefined = {
      ...identity("ssh://git@ssh.git.example.test:7999/web/shop.git", "bitbucket-data-center"),
      canonicalKey: "git.example.test/web/shop",
      webUrl: "https://git.example.test:8443/Bitbucket/projects/WEB/repos/shop",
    };
    expect(
      originAdmitsThreadPullRequest(sshSeparateHostRefined, {
        url: "https://git.example.test:8443/Bitbucket/projects/WEB/repos/shop/pull-requests/7",
        number: 7,
      }),
    ).toBe(true);
    expect(
      originAdmitsThreadPullRequest(sshSeparateHostRefined, {
        url: "https://git.example.test:8443/bitbucket/projects/WEB/repos/shop/pull-requests/7",
        number: 7,
      }),
    ).toBe(false);
    expect(
      originAdmitsThreadPullRequest(sshMountedRefined, {
        url: "https://git.example.test:9443/bb1/projects/WEB/repos/shop/pull-requests/7",
        number: 7,
      }),
    ).toBe(false);
  });

  it("refuses every target without an exact origin identity", () => {
    const target = { url: "https://github.com/team/repo/pull/12", number: 12 };
    expect(originAdmitsThreadPullRequest(null, target)).toBe(false);
    expect(
      originAdmitsThreadPullRequest(
        {
          ...identity("git@github.com:team/repo.git", "github"),
          locator: {
            source: "git-remote",
            remoteName: "upstream",
            remoteUrl: "git@github.com:team/repo.git",
          },
        },
        target,
      ),
    ).toBe(false);
  });
});
