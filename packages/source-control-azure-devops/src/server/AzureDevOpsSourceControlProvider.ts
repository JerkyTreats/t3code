import { SourceControlProviderKind } from "@t3tools/contracts";
import {
  requireAzureDevOpsRepositoryTarget,
  requireAzureDevOpsChangeRequestTarget,
} from "@t3tools/source-control-core/server/fork/originHostedProviderPolicy";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { SourceControlProviderError, type ChangeRequest } from "@t3tools/contracts";

import * as AzureDevOpsChangeRequestTemplate from "./azureDevOpsChangeRequestTemplate.ts";
import * as SourceControlHost from "@t3tools/source-control-core/server/SourceControlHost";
import * as AzureDevOpsCli from "./AzureDevOpsCli.ts";
import type { NormalizedAzureDevOpsPullRequestRecord } from "./azureDevOpsPullRequests.ts";
import * as SourceControlProvider from "@t3tools/source-control-core/server/SourceControlProvider";
import { azureDevOpsRepositoryTargetFromPublication } from "@t3tools/source-control-core/server/fork/AzureDevOpsRepositoryTarget";
import {
  combinedAuthOutput,
  firstSafeAuthLine,
  providerAuth,
  type SourceControlAuthProbeInput,
  type SourceControlCliDiscoverySpec,
} from "@t3tools/source-control-core/server/discovery";

function parseAzureAuth(input: SourceControlAuthProbeInput) {
  const account = input.stdout.trim().split(/\r?\n/)[0]?.trim();

  if (input.exitCode !== 0) {
    return providerAuth({
      status: "unauthenticated",
      detail:
        firstSafeAuthLine(combinedAuthOutput(input)) ?? "Run `az login` to authenticate Azure CLI.",
    });
  }

  if (account !== undefined && account.length > 0) {
    return providerAuth({
      status: "authenticated",
      account,
      host: "dev.azure.com",
    });
  }

  return providerAuth({
    status: "unknown",
    host: "dev.azure.com",
    detail: "Azure CLI account status could not be parsed.",
  });
}

export const discovery = {
  type: "cli",
  kind: SourceControlProviderKind.make("azure-devops"),
  label: "Azure DevOps",
  executable: "az",
  // `az --version` asks the network whether a newer CLI exists (~2 s); `az version` stays local
  // (~0.25 s), and its YAML starts with the `azure-cli: <version>` line discovery shows.
  versionArgs: ["version", "--output", "yaml"],
  authArgs: ["account", "show", "--query", "user.name", "-o", "tsv"],
  probeTimeoutMs: AzureDevOpsCli.AZ_TIMEOUT_MS,
  parseAuth: parseAzureAuth,
  installHint:
    "Install the Azure command-line tools (`az`), then enable Azure DevOps support with `az extension add --name azure-devops`.",
} satisfies SourceControlCliDiscoverySpec;

function toChangeRequest(summary: NormalizedAzureDevOpsPullRequestRecord): ChangeRequest {
  return {
    provider: SourceControlProviderKind.make("azure-devops"),
    number: summary.number,
    title: summary.title,
    url: summary.url,
    baseRefName: summary.baseRefName,
    headRefName: summary.headRefName,
    ...(summary.headSha !== undefined ? { headSha: summary.headSha } : {}),
    state: summary.state,
    ...(summary.isDraft === true ? { isDraft: true } : {}),
    closedAt: summary.closedAt ?? null,
    mergedAt: summary.mergedAt ?? null,
    updatedAt: summary.updatedAt,
    isCrossRepository: summary.isCrossRepository,
  };
}

export const make = Effect.gen(function* () {
  const azure = yield* AzureDevOpsCli.AzureDevOpsCli;
  const { git } = yield* SourceControlHost.SourceControlHost;

  return SourceControlProvider.SourceControlProvider.of({
    kind: SourceControlProviderKind.make("azure-devops"),
    // Azure lists fork pull requests by source branch with no owner filter, so read a full page.
    headBranchProbe: ({ headSelectors }) => ({
      headSelectors: headSelectors.filter((selector) => !selector.includes(":")),
      limit: 100,
    }),
    readChangeRequestTemplate: Effect.fn(
      "AzureDevOpsSourceControlProvider.readChangeRequestTemplate",
    )(
      function* ({ cwd }) {
        // Azure uses the repository default branch even when the PR targets another branch.
        const remoteName = yield* git.resolvePrimaryRemoteName(cwd);
        const defaultRef = yield* git.execute({
          operation: "AzureDevOpsSourceControlProvider.resolveDefaultBranch",
          cwd,
          args: ["symbolic-ref", `refs/remotes/${remoteName}/HEAD`],
        });
        return yield* AzureDevOpsChangeRequestTemplate.detect(
          cwd,
          defaultRef.stdout.replace(/\r?\n$/, ""),
          git.execute,
        );
      },
      Effect.orElseSucceed(() => Option.none()),
    ),
    listChangeRequests: Effect.fn("AzureDevOpsSourceControlProvider.listChangeRequests")(
      function (input) {
        const source = SourceControlProvider.sourceControlRefFromInput(input);
        return requireAzureDevOpsRepositoryTarget({
          cwd: input.cwd,
          context: input.context,
          operation: "listChangeRequests",
          reference: input.headSelector,
        }).pipe(
          Effect.flatMap((target) =>
            azure.listPullRequests({
              cwd: input.cwd,
              ...target,
              headSelector: input.headSelector,
              ...(source !== undefined ? { source } : {}),
              state: input.state,
              ...(input.limit !== undefined ? { limit: input.limit } : {}),
            }),
          ),
          Effect.map((items) => items.map(toChangeRequest)),
          Effect.mapError(
            (error) =>
              new SourceControlProviderError({
                provider: SourceControlProviderKind.make("azure-devops"),
                operation: "listChangeRequests",
                command: error.command,
                cwd: input.cwd,
                reference: SourceControlProvider.transportSafeSourceControlErrorValue(
                  input.headSelector,
                ),
                detail: error.detail,
                cause: error,
              }),
          ),
        );
      },
    ),
    getChangeRequest: Effect.fn("AzureDevOpsSourceControlProvider.getChangeRequest")(
      function (input) {
        return requireAzureDevOpsRepositoryTarget({
          cwd: input.cwd,
          context: input.context,
          operation: "getChangeRequest",
          reference: input.reference,
        }).pipe(
          Effect.flatMap((target) =>
            azure
              .getPullRequest({
                cwd: input.cwd,
                organization: target.organization,
                reference: input.reference,
              })
              .pipe(
                Effect.flatMap((changeRequest) =>
                  requireAzureDevOpsChangeRequestTarget({
                    cwd: input.cwd,
                    operation: "getChangeRequest",
                    reference: input.reference,
                    target,
                    changeRequest,
                  }),
                ),
              ),
          ),
          Effect.map(toChangeRequest),
          Effect.mapError(
            (error) =>
              new SourceControlProviderError({
                provider: SourceControlProviderKind.make("azure-devops"),
                operation: "getChangeRequest",
                command: error.command,
                cwd: input.cwd,
                reference: SourceControlProvider.transportSafeSourceControlErrorValue(
                  input.reference,
                ),
                detail: error.detail,
                cause: error,
              }),
          ),
        );
      },
    ),
    createsDraftChangeRequests: true,
    createChangeRequest: Effect.fn("AzureDevOpsSourceControlProvider.createChangeRequest")(
      function (input) {
        const source = SourceControlProvider.sourceControlRefFromInput(input);
        return requireAzureDevOpsRepositoryTarget({
          cwd: input.cwd,
          context: input.context,
          operation: "createChangeRequest",
          reference: input.headSelector,
        }).pipe(
          Effect.flatMap((target) =>
            azure.createPullRequest({
              cwd: input.cwd,
              ...target,
              baseBranch: input.baseRefName,
              headSelector: input.headSelector,
              ...(source !== undefined ? { source } : {}),
              ...(input.target !== undefined ? { target: input.target } : {}),
              title: input.title,
              bodyFile: input.bodyFile,
              ...(input.draft === true ? { draft: true } : {}),
            }),
          ),
          Effect.mapError(
            (error) =>
              new SourceControlProviderError({
                provider: SourceControlProviderKind.make("azure-devops"),
                operation: "createChangeRequest",
                command: error.command,
                cwd: input.cwd,
                reference: SourceControlProvider.transportSafeSourceControlErrorValue(
                  input.headSelector,
                ),
                detail: error.detail,
                cause: error,
              }),
          ),
        );
      },
    ),
    getRepositoryCloneUrls: Effect.fn("AzureDevOpsSourceControlProvider.getRepositoryCloneUrls")(
      function (input) {
        const target: Effect.Effect<
          {
            readonly repository: string;
            readonly organization?: string;
            readonly project?: string;
          },
          SourceControlProviderError
        > = input.context
          ? requireAzureDevOpsRepositoryTarget({
              cwd: input.cwd,
              context: input.context,
              operation: "getRepositoryCloneUrls",
            })
          : (() => {
              const target = input.providerBaseUrl
                ? azureDevOpsRepositoryTargetFromPublication({
                    providerBaseUrl: input.providerBaseUrl,
                    repository: input.repository,
                  })
                : null;
              return target
                ? Effect.succeed(target)
                : Effect.fail(
                    new SourceControlProviderError({
                      provider: SourceControlProviderKind.make("azure-devops"),
                      operation: "getRepositoryCloneUrls",
                      cwd: input.cwd,
                      repository: SourceControlProvider.transportSafeSourceControlErrorValue(
                        input.repository,
                      ),
                      detail:
                        "An explicit Azure organization endpoint and project repository path are required.",
                    }),
                  );
            })();
        return target.pipe(
          Effect.flatMap((resolvedTarget) =>
            azure.getRepositoryCloneUrls({ cwd: input.cwd, ...resolvedTarget }),
          ),
          Effect.mapError(
            (error) =>
              new SourceControlProviderError({
                provider: SourceControlProviderKind.make("azure-devops"),
                operation: "getRepositoryCloneUrls",
                command: error.command,
                cwd: input.cwd,
                repository: SourceControlProvider.transportSafeSourceControlErrorValue(
                  input.repository,
                ),
                detail: error.detail,
                cause: error,
              }),
          ),
        );
      },
    ),
    createRepository: Effect.fn("AzureDevOpsSourceControlProvider.createRepository")(
      function (input) {
        const target = azureDevOpsRepositoryTargetFromPublication(input);
        if (target === null) {
          return Effect.fail(
            new SourceControlProviderError({
              provider: SourceControlProviderKind.make("azure-devops"),
              operation: "createRepository",
              cwd: input.cwd,
              repository: SourceControlProvider.transportSafeSourceControlErrorValue(
                input.repository,
              ),
              detail:
                "Azure DevOps publication requires an explicit organization, project, and repository.",
            }),
          );
        }
        return azure.createRepository({ ...input, ...target }).pipe(
          Effect.mapError(
            (error) =>
              new SourceControlProviderError({
                provider: SourceControlProviderKind.make("azure-devops"),
                operation: "createRepository",
                command: error.command,
                cwd: input.cwd,
                repository: SourceControlProvider.transportSafeSourceControlErrorValue(
                  input.repository,
                ),
                detail: error.detail,
                cause: error,
              }),
          ),
        );
      },
    ),
    getDefaultBranch: Effect.fn("AzureDevOpsSourceControlProvider.getDefaultBranch")(
      function (input) {
        return requireAzureDevOpsRepositoryTarget({
          cwd: input.cwd,
          context: input.context,
          operation: "getDefaultBranch",
        }).pipe(
          Effect.flatMap((target) => azure.getDefaultBranch({ cwd: input.cwd, ...target })),
          Effect.mapError(
            (error) =>
              new SourceControlProviderError({
                provider: SourceControlProviderKind.make("azure-devops"),
                operation: "getDefaultBranch",
                command: error.command,
                cwd: input.cwd,
                detail: error.detail,
                cause: error,
              }),
          ),
        );
      },
    ),
    // `az repos pr checkout` ignores git failures: in a single-branch clone its checkout fails
    // and its pull then merges the pull request into the current branch.
    checkoutChangeRequest: Effect.fn("AzureDevOpsSourceControlProvider.checkoutChangeRequest")(
      function* (input) {
        // Fork F06: the pull request must belong to the exact origin repository, and its branch
        // is fetched from literal origin.
        const target = yield* requireAzureDevOpsRepositoryTarget({
          cwd: input.cwd,
          context: input.context,
          operation: "checkoutChangeRequest",
          reference: input.reference,
        });
        const pullRequest = yield* azure
          .getPullRequest({
            cwd: input.cwd,
            organization: target.organization,
            reference: input.reference,
          })
          .pipe(
            Effect.flatMap((changeRequest) =>
              requireAzureDevOpsChangeRequestTarget({
                cwd: input.cwd,
                operation: "checkoutChangeRequest",
                reference: input.reference,
                target,
                changeRequest,
              }),
            ),
          );
        if (pullRequest.isCrossRepository)
          return yield* new SourceControlProviderError({
            provider: SourceControlProviderKind.make("azure-devops"),
            operation: "checkoutChangeRequest",
            cwd: input.cwd,
            reference: SourceControlProvider.transportSafeSourceControlErrorValue(input.reference),
            detail: "Checking out an Azure DevOps pull request from a fork is not supported.",
          });
        const branch = pullRequest.headRefName;
        const remoteBranch = {
          cwd: input.cwd,
          remoteName: "origin",
          remoteBranch: branch,
        };
        // An existing branch is only switched to; the caller advances it without losing commits.
        if ((yield* git.listLocalBranchNames(input.cwd)).includes(branch))
          yield* git.fetchRemoteTrackingBranch(remoteBranch);
        else yield* git.fetchRemoteBranch({ ...remoteBranch, localBranch: branch });
        yield* git.switchRef({ cwd: input.cwd, refName: branch });
      },
      (effect, input) =>
        effect.pipe(
          Effect.mapError((error) =>
            error._tag === "SourceControlProviderError"
              ? error
              : new SourceControlProviderError({
                  provider: SourceControlProviderKind.make("azure-devops"),
                  operation: "checkoutChangeRequest",
                  command: error.command,
                  cwd: input.cwd,
                  reference: SourceControlProvider.transportSafeSourceControlErrorValue(
                    input.reference,
                  ),
                  detail: error.detail,
                  cause: error,
                }),
          ),
        ),
    ),
  });
});
