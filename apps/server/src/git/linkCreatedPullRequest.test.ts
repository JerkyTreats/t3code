import { CommandId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { GitRunStackedActionResult } from "@t3tools/contracts/git";
import type { OrchestrationProjectShell } from "@t3tools/contracts/orchestrationProject";
import type { OrchestrationV2ServerCommand as OrchestrationCommand } from "@t3tools/contracts/orchestrationV2";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { SourceControlProviderKind } from "@t3tools/contracts/sourceControl";
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Ref from "effect/Ref";

import * as Orchestrator from "../orchestration-v2/Orchestrator.ts";
import {
  type PullRequestTestThread,
  v2PullRequestThread,
} from "../../testkit/PullRequestFixtures.ts";
import * as RepositoryIdentityResolver from "../project/RepositoryIdentityResolver.ts";
import { createdPullRequestKey, linkCreatedPullRequest } from "./linkCreatedPullRequest.ts";

const PROJECT_ID = ProjectId.make("project-1");
const THREAD_ID = ThreadId.make("thread-1");
const commandId = Effect.succeed(CommandId.make("server:pr-created-link:test"));

const project: OrchestrationProjectShell = {
  id: PROJECT_ID,
  title: "Project",
  workspaceRoot: "/workspace/project",
  defaultModelSelection: null,
  scripts: [],
  repositoryIdentity: {
    canonicalKey: "github.acme.test/platform/api",
    locator: {
      source: "git-remote",
      remoteName: "origin",
      remoteUrl: "git@github.acme.test:Platform/API.git",
    },
    provider: SourceControlProviderKind.make("github"),
    displayName: "Platform/API",
    owner: "Platform",
    name: "API",
  },
  createdAt: "2026-08-01T00:00:00.000Z",
  updatedAt: "2026-08-01T00:00:00.000Z",
};

const thread: PullRequestTestThread = {
  id: THREAD_ID,
  projectId: PROJECT_ID,
  title: "Thread",
  modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5" },
  runtimeMode: "full-access",
  interactionMode: "default",
  branch: null,
  worktreePath: null,
  pullRequests: [],
  createdAt: "2026-08-01T00:00:00.000Z",
  updatedAt: "2026-08-20T00:00:00.000Z",
  archivedAt: null,
  settledOverride: null,
  settledAt: null,
  latestUserMessageAt: "2026-08-20T00:00:00.000Z",
};

function prResult(pr: GitRunStackedActionResult["pr"]): Pick<GitRunStackedActionResult, "pr"> {
  return { pr };
}

const layerDependenciesFor = (
  dispatch: Orchestrator.OrchestratorV2Shape["dispatch"],
  threadShell: PullRequestTestThread | null = thread,
) =>
  Layer.mergeAll(
    Layer.mock(RepositoryIdentityResolver.RepositoryIdentityResolver)({
      resolve: (cwd) =>
        Effect.succeed(
          cwd === "/work/tracked"
            ? {
                ...project.repositoryIdentity!,
                canonicalKey: "github.acme.test/platform/tracked",
                locator: {
                  source: "git-remote" as const,
                  remoteName: "origin",
                  remoteUrl: "git@github.acme.test:Platform/Tracked.git",
                },
                displayName: "Platform/Tracked",
                name: "Tracked",
              }
            : cwd === "/work/project"
              ? (project.repositoryIdentity ?? null)
              : null,
        ),
    }),
    Layer.mock(Orchestrator.OrchestratorV2)({
      getThreadShell: () => Effect.succeed(threadShell ? v2PullRequestThread(threadShell) : null),
      dispatch,
    }),
  );

const recordingDispatch = Effect.fn("recordingDispatch")(function* () {
  const commands = yield* Ref.make<ReadonlyArray<OrchestrationCommand>>([]);
  const dispatch: Orchestrator.OrchestratorV2Shape["dispatch"] = (command) =>
    Ref.update(commands, (recorded) => [...recorded, command]).pipe(
      Effect.as({ sequence: 1, storedEvents: [] }),
    );
  return { commands, dispatch };
});

describe("createdPullRequestKey", () => {
  it("links a recognisable URL only when it matches origin", () => {
    expect(
      createdPullRequestKey(
        prResult({
          status: "created",
          number: 12,
          url: "https://github.acme.test/Platform/API/pull/12",
        }),
        project.repositoryIdentity,
      ),
    ).toEqual({
      host: "github.acme.test",
      repository: "platform/api",
      number: 12,
      url: "https://github.acme.test/Platform/API/pull/12",
    });
    expect(
      createdPullRequestKey(
        prResult({ status: "created", number: 12, url: "https://github.com/Other/Fork/pull/12" }),
        project.repositoryIdentity,
      ),
    ).toBeNull();
  });

  it("links exact custom ports and Azure native identities while rejecting foreign targets", () => {
    const cases = [
      {
        provider: SourceControlProviderKind.make("github"),
        remote: "https://github.example.test:8443/team/repo.git",
        url: "https://github.example.test:8443/team/repo/pull/12",
        host: "github.example.test:8443",
        repository: "team/repo",
      },
      {
        provider: SourceControlProviderKind.make("gitlab"),
        remote: "https://gitlab.example.test:8443/team/repo.git",
        url: "https://gitlab.example.test:8443/team/repo/-/merge_requests/12",
        host: "gitlab.example.test:8443",
        repository: "team/repo",
      },
      {
        provider: SourceControlProviderKind.make("forgejo"),
        remote: "https://forge.example.test:8443/team/repo.git",
        url: "https://forge.example.test:8443/team/repo/pulls/12",
        host: "forge.example.test:8443",
        repository: "team/repo",
      },
      {
        provider: SourceControlProviderKind.make("azure-devops"),
        remote: "https://dev.azure.com/org/project/_git/repo",
        url: "https://dev.azure.com/org/project/_git/repo/pullrequest/12",
        host: "dev.azure.com",
        repository: "repo",
      },
      {
        provider: SourceControlProviderKind.make("azure-devops"),
        remote: "git@ssh.dev.azure.com:v3/org/project/repo",
        url: "https://dev.azure.com/org/project/_git/repo/pullrequest/12",
        host: "ssh.dev.azure.com",
        repository: "repo",
      },
      {
        provider: SourceControlProviderKind.make("azure-devops"),
        remote: "https://org.visualstudio.com/project/_git/repo",
        url: "https://dev.azure.com/org/project/_git/repo/pullrequest/12",
        host: "org.visualstudio.com",
        repository: "repo",
      },
    ];
    for (const item of cases) {
      const boundProject = {
        ...project,
        repositoryIdentity: {
          ...project.repositoryIdentity!,
          provider: item.provider,
          locator: { source: "git-remote" as const, remoteName: "origin", remoteUrl: item.remote },
        },
      };
      expect(
        createdPullRequestKey(
          prResult({ status: "created", number: 12, url: item.url }),
          boundProject.repositoryIdentity,
        ),
      ).toEqual({ host: item.host, repository: item.repository, number: 12, url: item.url });
      const foreign = item.url.includes(":8443")
        ? item.url.replace(":8443", ":9443")
        : item.url.replace("/org/project/", "/other/project/");
      expect(
        createdPullRequestKey(
          prResult({ status: "created", number: 12, url: foreign }),
          boundProject.repositoryIdentity,
        ),
      ).toBeNull();
    }
  });

  it("refuses an unreadable URL", () => {
    expect(
      createdPullRequestKey(
        prResult({ status: "opened_existing", number: 3, url: "https://ghe.internal/x/3" }),
        project.repositoryIdentity,
      ),
    ).toBeNull();
    expect(
      createdPullRequestKey(
        prResult({ status: "created", number: 3, url: "https://ghe.internal/x/3" }),
        undefined,
      ),
    ).toBeNull();
  });
});

describe("linkCreatedPullRequest", () => {
  it.effect("links a created pull request to the thread with source created", () =>
    Effect.gen(function* () {
      const { commands, dispatch } = yield* recordingDispatch();
      yield* linkCreatedPullRequest({
        threadId: THREAD_ID,
        result: prResult({
          status: "created",
          number: 42,
          url: "https://github.acme.test/Platform/API/pull/42",
        }),
        cwd: "/work/project",
        commandId,
      }).pipe(Effect.provide(layerDependenciesFor(dispatch)));
      // A tracked checkout links only when the URL is that checkout's exact origin.
      yield* linkCreatedPullRequest({
        threadId: THREAD_ID,
        result: prResult({
          status: "created",
          number: 7,
          url: "https://github.acme.test/Platform/Tracked/pull/7",
        }),
        cwd: "/work/tracked",
        commandId,
      }).pipe(Effect.provide(layerDependenciesFor(dispatch)));
      // An unreadable URL never falls back to the checkout or the project.
      yield* linkCreatedPullRequest({
        threadId: THREAD_ID,
        result: prResult({ status: "created", number: 8, url: "https://ghe.internal/x/8" }),
        cwd: "/work/tracked",
        commandId,
      }).pipe(Effect.provide(layerDependenciesFor(dispatch)));

      expect(
        (yield* Ref.get(commands)).map((command) => "repository" in command && command.repository),
      ).toEqual(["platform/api", "platform/tracked"]);
      expect((yield* Ref.get(commands)).slice(0, 1)).toEqual([
        {
          type: "thread.pull-request.link",
          commandId: "server:pr-created-link:test",
          threadId: THREAD_ID,
          host: "github.acme.test",
          repository: "platform/api",
          number: 42,
          url: "https://github.acme.test/Platform/API/pull/42",
          source: "created",
        },
      ]);
    }),
  );
});
