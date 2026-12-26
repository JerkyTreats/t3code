import {
  SourceControlProviderError,
  SourceControlProviderKind,
} from "@t3tools/contracts/sourceControl";
import { PullRequestProviderError } from "../PullRequestProvider.ts";
import { azureDevOpsRepositoryTargetFromOrigin } from "./AzureDevOpsRepositoryTarget.ts";
import { gitLabRepositoryTargetFromOrigin } from "./GitLabRepositoryTarget.ts";
import * as Effect from "effect/Effect";
import { normalizeGitRemoteMutationTarget, parseGitRemoteRepository } from "@t3tools/shared/git";
import * as SourceControlProvider from "../SourceControlProvider.ts";
import {
  gitLabRepositoryTargetFromContext,
  type GitLabRepositoryTarget,
} from "./GitLabRepositoryTarget.ts";
import {
  azureDevOpsRepositoryTargetFromContext,
  azureDevOpsChangeRequestBelongsToTarget,
  type AzureDevOpsRepositoryTarget,
} from "./AzureDevOpsRepositoryTarget.ts";
import { selectOriginRemote } from "./originOnlySourceControlPolicy.ts";

/**
 * gh and glab let a URL selector override --repo. Reduce an origin-matching
 * URL to its number so the explicit repository remains the only CLI authority.
 * Non-URL branch and numeric selectors keep their existing CLI interpretation.
 */
export function originChangeRequestSelector(input: {
  readonly provider: SourceControlProviderKind;
  /** Exact origin host, including any custom port, followed by its repository path. */
  readonly repository: string;
  readonly reference: string;
}): string | null {
  const reference = input.reference.trim();
  // GitHub's owner:branch selector filters PRs within --repo; it is not a URL target.
  if (input.provider === "github" && /^[a-z\d][a-z\d-]*:[^/\s][^:\s]*$/iu.test(reference)) {
    return input.reference;
  }
  if (!/^(?:[a-z][a-z\d+.-]*:|\/\/)/iu.test(reference)) return input.reference;

  try {
    const url = new URL(reference);
    const origin = new URL(`https://${input.repository}`);
    if (
      (url.protocol !== "https:" && url.protocol !== "http:") ||
      url.username ||
      url.password ||
      origin.username ||
      origin.password ||
      url.host.toLowerCase() !== origin.host.toLowerCase()
    )
      return null;

    const match =
      input.provider === "github"
        ? /^\/([^/]+\/[^/]+)\/pull\/([1-9]\d*)\/?$/u.exec(url.pathname)
        : /^\/(.+)\/-\/merge_requests\/([1-9]\d*)\/?$/u.exec(url.pathname);
    if (!match?.[1] || !match[2]) return null;
    const repository = origin.pathname.slice(1);
    const matches =
      input.provider === "github"
        ? match[1].toLowerCase() === repository.toLowerCase()
        : match[1] === repository;
    return matches ? match[2] : null;
  } catch {
    return null;
  }
}

/** Decode an explicit origin selector without consulting checkout or CLI defaults. */
export function gitHubRepositoryTargetFromSelector(repository: string): {
  readonly host: string;
  readonly owner: string;
  readonly name: string;
} | null {
  try {
    const target = new URL(`https://${repository}`);
    const match = /^\/([a-z\d][a-z\d-]*)\/([a-z\d_.-]+)$/iu.exec(target.pathname);
    if (!match || target.username || target.password || target.search || target.hash) return null;
    if (`${target.host}${target.pathname}`.toLowerCase() !== repository.toLowerCase()) return null;
    return { host: target.host.toLowerCase(), owner: match[1]!, name: match[2]! };
  } catch {
    return null;
  }
}

function repositoryFromContext(
  context: SourceControlProvider.SourceControlProviderContext | undefined,
): string | null {
  if (!context || context.provider.kind !== "github" || context.remoteName !== "origin") {
    return null;
  }
  const canonical = normalizeGitRemoteMutationTarget(context.remoteUrl);
  const [host, ...path] = canonical.split("/");
  if (!host || path.length < 2) return null;
  return [host, ...path].join("/");
}

/** Filter search results before their node IDs start additional hosted reads. */
export function originBatchRows<Item extends { readonly repository: string }>(
  repositories: ReadonlyArray<string>,
  rows: ReadonlyArray<Item>,
): ReadonlyArray<Item> {
  const admitted = new Set(repositories.map((repository) => repository.toLowerCase()));
  return rows.filter((row) => admitted.has(row.repository.toLowerCase()));
}

/** Only the checkout's live origin can select the GitHub login passed to an agent. */
export function gitHubAgentRepository(
  context: SourceControlProvider.SourceControlProviderContext,
  remotes: ReadonlyArray<{ readonly name: string; readonly url: string }>,
) {
  const expected = repositoryFromContext(context);
  const origin = selectOriginRemote(remotes);
  if (
    !expected ||
    !origin ||
    !parseGitRemoteRepository(origin.url) ||
    normalizeGitRemoteMutationTarget(origin.url) !== expected
  )
    return null;
  return gitHubRepositoryTargetFromSelector(expected);
}

export function requireGitHubRepository(input: {
  readonly cwd: string;
  readonly operation:
    | "listChangeRequests"
    | "getChangeRequest"
    | "createChangeRequest"
    | "getDefaultBranch"
    | "checkoutChangeRequest";
  readonly context: SourceControlProvider.SourceControlProviderContext | undefined;
  readonly reference: string | undefined;
}): Effect.Effect<string, SourceControlProviderError> {
  const repository = repositoryFromContext(input.context);
  return repository
    ? Effect.succeed(repository)
    : Effect.fail(
        new SourceControlProviderError({
          provider: SourceControlProviderKind.make("github"),
          operation: input.operation,
          cwd: input.cwd,
          ...(input.reference
            ? {
                reference: SourceControlProvider.transportSafeSourceControlErrorValue(
                  input.reference,
                ),
              }
            : {}),
          detail: "Origin-only policy requires an exact GitHub origin repository context.",
        }),
      );
}

export function requireGitLabRepositoryTarget(input: {
  readonly cwd: string;
  readonly context: SourceControlProvider.SourceControlProviderContext | undefined;
  readonly operation:
    | "listChangeRequests"
    | "getChangeRequest"
    | "createChangeRequest"
    | "getRepositoryCloneUrls"
    | "getDefaultBranch"
    | "checkoutChangeRequest";
  readonly reference?: string;
}): Effect.Effect<GitLabRepositoryTarget, SourceControlProviderError> {
  const target = gitLabRepositoryTargetFromContext(input.context);
  return target
    ? Effect.succeed(target)
    : Effect.fail(
        new SourceControlProviderError({
          provider: SourceControlProviderKind.make("gitlab"),
          operation: input.operation,
          cwd: input.cwd,
          ...(input.reference === undefined
            ? {}
            : {
                reference: SourceControlProvider.transportSafeSourceControlErrorValue(
                  input.reference,
                ),
              }),
          detail: "Origin-only policy requires an exact GitLab origin repository context.",
        }),
      );
}

export function requireAzureDevOpsRepositoryTarget(input: {
  readonly cwd: string;
  readonly context: SourceControlProvider.SourceControlProviderContext | undefined;
  readonly operation:
    | "listChangeRequests"
    | "getChangeRequest"
    | "createChangeRequest"
    | "getRepositoryCloneUrls"
    | "getDefaultBranch"
    | "checkoutChangeRequest";
  readonly reference?: string;
}): Effect.Effect<AzureDevOpsRepositoryTarget, SourceControlProviderError> {
  const target = azureDevOpsRepositoryTargetFromContext(input.context);
  return target
    ? Effect.succeed(target)
    : Effect.fail(
        new SourceControlProviderError({
          provider: SourceControlProviderKind.make("azure-devops"),
          operation: input.operation,
          cwd: input.cwd,
          ...(input.reference === undefined
            ? {}
            : {
                reference: SourceControlProvider.transportSafeSourceControlErrorValue(
                  input.reference,
                ),
              }),
          detail: "Origin-only policy requires an exact Azure DevOps origin repository context.",
        }),
      );
}

export function requireAzureDevOpsChangeRequestTarget<
  A extends { readonly number: number; readonly url: string },
>(input: {
  readonly cwd: string;
  readonly operation: "getChangeRequest" | "checkoutChangeRequest";
  readonly reference: string;
  readonly target: AzureDevOpsRepositoryTarget;
  readonly changeRequest: A;
}): Effect.Effect<A, SourceControlProviderError> {
  return azureDevOpsChangeRequestBelongsToTarget(input.changeRequest, input.target)
    ? Effect.succeed(input.changeRequest)
    : Effect.fail(
        new SourceControlProviderError({
          provider: SourceControlProviderKind.make("azure-devops"),
          operation: input.operation,
          cwd: input.cwd,
          reference: SourceControlProvider.transportSafeSourceControlErrorValue(input.reference),
          detail: "Origin-only policy rejected an Azure DevOps pull request outside origin.",
        }),
      );
}

export const requireAzureDevOpsPullRequestTarget = (input: {
  readonly cwd: string;
  readonly operation: string;
  readonly origin?: { readonly remoteName: string; readonly remoteUrl: string } | undefined;
}): Effect.Effect<AzureDevOpsRepositoryTarget, PullRequestProviderError> => {
  const target = azureDevOpsRepositoryTargetFromOrigin(input.origin);
  return target === null
    ? Effect.fail(
        new PullRequestProviderError({
          provider: SourceControlProviderKind.make("azure-devops"),
          operation: input.operation,
          reason: "failed",
          detail: "Origin-only policy requires an exact Azure DevOps origin repository.",
        }),
      )
    : Effect.succeed(target);
};

export const requireAzurePullRequestMembership = <
  A extends {
    readonly number: number;
    readonly url: string;
    readonly location: { readonly project: string; readonly repository: string } | null;
  },
>(input: {
  readonly operation: string;
  readonly target: AzureDevOpsRepositoryTarget;
  readonly pullRequest: A;
}): Effect.Effect<A, PullRequestProviderError> =>
  azureDevOpsChangeRequestBelongsToTarget(input.pullRequest, input.target) &&
  (input.pullRequest.location === null ||
    (input.pullRequest.location.project.toLowerCase() === input.target.project.toLowerCase() &&
      input.pullRequest.location.repository.toLowerCase() ===
        input.target.repository.toLowerCase()))
    ? Effect.succeed(input.pullRequest)
    : Effect.fail(
        new PullRequestProviderError({
          provider: SourceControlProviderKind.make("azure-devops"),
          operation: input.operation,
          reason: "failed",
          detail: "Origin-only policy rejected an Azure DevOps pull request outside origin.",
        }),
      );

export const requireGitLabPullRequestTarget = (input: {
  readonly operation: string;
  readonly origin?: { readonly remoteName: string; readonly remoteUrl: string } | undefined;
}): Effect.Effect<GitLabRepositoryTarget, PullRequestProviderError> => {
  const target = gitLabRepositoryTargetFromOrigin(input.origin);
  return target === null
    ? Effect.fail(
        new PullRequestProviderError({
          provider: SourceControlProviderKind.make("gitlab"),
          operation: input.operation,
          reason: "failed",
          detail: "Origin-only policy requires an exact GitLab origin repository.",
        }),
      )
    : Effect.succeed(target);
};

export function bitbucketOriginHostFailure(
  originHost: string | undefined,
  apiHost: string,
): {
  readonly reason: "origin-context-required" | "origin-host-mismatch";
  readonly originHost?: string;
} | null {
  const normalized = originHost?.trim().toLowerCase();
  if (!normalized) return { reason: "origin-context-required" };
  return normalized === apiHost.toLowerCase() ||
    (normalized === "bitbucket.org" && apiHost.toLowerCase() === "api.bitbucket.org")
    ? null
    : { reason: "origin-host-mismatch", originHost: normalized };
}

type BitbucketOriginSelection =
  | { readonly kind: "inspect-remotes" }
  | { readonly kind: "missing-origin" }
  | { readonly kind: "target"; readonly url: string }
  | {
      readonly kind: "host-refused";
      readonly failure: NonNullable<ReturnType<typeof bitbucketOriginHostFailure>>;
    };

/** A bound Bitbucket origin takes precedence; otherwise only a local literal origin may supply it. */
export function selectBitbucketOrigin(input: {
  readonly context?: SourceControlProvider.SourceControlProviderContext;
  readonly remotes?: ReadonlyArray<{ readonly name: string; readonly url: string }>;
  readonly apiHost: string;
}): BitbucketOriginSelection {
  const context = input.context;
  const bound = context?.provider.kind === "bitbucket" && context.remoteName === "origin";
  if (!bound && input.remotes === undefined) return { kind: "inspect-remotes" };
  const url = bound ? context.remoteUrl : selectOriginRemote(input.remotes ?? [])?.url;
  if (url === undefined) return { kind: "missing-origin" };
  const host = bitbucketRemoteHost(url);
  if (!bound && host === null) return { kind: "missing-origin" };
  const failure = bitbucketOriginHostFailure(host ?? undefined, input.apiHost);
  return failure === null ? { kind: "target", url } : { kind: "host-refused", failure };
}

function bitbucketRemoteHost(remoteUrl: string): string | null {
  const trimmed = remoteUrl.trim();
  const scpMatch = /^[^@\s/:]+@([^:/\s]+):/.exec(trimmed);
  if (scpMatch?.[1]) return scpMatch[1].toLowerCase();
  try {
    return new URL(trimmed).host.toLowerCase();
  } catch {
    return null;
  }
}

export function originForgejoChangeRequestNumber(
  context: SourceControlProvider.SourceControlProviderContext | undefined,
  reference: string,
): string | null {
  if (!context || context.remoteName !== "origin") return null;
  const [host, ...repositoryPath] = normalizeGitRemoteMutationTarget(context.remoteUrl).split("/");
  if (!host || repositoryPath.length < 2) return null;
  const selector = /^#?([1-9]\d*)$/u.exec(reference.trim());
  if (selector?.[1]) return selector[1];
  try {
    const url = new URL(reference);
    const prefix = `/${repositoryPath.join("/")}/pulls/`;
    const match = url.pathname.startsWith(prefix)
      ? /^([1-9]\d*)(?:\/(?:files|commits))?\/?$/u.exec(url.pathname.slice(prefix.length))
      : null;
    return (url.protocol === "http:" || url.protocol === "https:") &&
      !url.username &&
      !url.password &&
      url.host.toLowerCase() === host.toLowerCase() &&
      match?.[1]
      ? match[1]
      : null;
  } catch {
    return null;
  }
}

/**
 * Hosted branch deletion writes only to the origin repository. A pull request
 * opened from another repository keeps its source branch, even when the viewer
 * can write there, because that repository is not product authority.
 */
export function isOriginHeadRepository(input: {
  readonly originRepositoryId: string;
  readonly headRepositoryId: string;
}): boolean {
  return input.originRepositoryId === input.headRepositoryId;
}

/**
 * Whether to offer source-branch deletion for a pull request. Only a head branch
 * GitHub reports as living in the origin repository qualifies; an unreported
 * relationship is not offered.
 */
export function offersOriginSourceBranchDeletion(isCrossRepository: boolean | undefined): boolean {
  return isCrossRepository === false;
}

const GITHUB_WEB_HOSTS = new Set(["github.com", "www.github.com"]);

/**
 * Fork F06: whether a GitHub media URL, or a redirect hop, may carry the github.com credential.
 * Repository-scoped media is admitted only for the exact github.com origin repository. Account
 * scoped `/user-attachments/` uploads name no repository and stay admitted as upstream has them.
 */
export function originAdmitsGitHubMedia(
  origin: SourceControlProvider.SourceControlProviderContext | null | undefined,
  url: URL,
): boolean {
  if (url.protocol !== "https:" || url.port || url.username || url.password) return false;
  if (/%5c/iu.test(url.pathname)) return false;
  const host = url.hostname.toLowerCase();
  const segments = url.pathname.split("/").filter((segment) => segment.length > 0);
  const prefixCount =
    GITHUB_WEB_HOSTS.has(host) && segments[0] === "user-attachments"
      ? 1
      : host === "api.github.com" || host === "media.githubusercontent.com"
        ? 3
        : 2;
  // Encoded slashes in the routing/repository prefix could smuggle a repository; release tags may carry %2F.
  if (segments.slice(0, prefixCount).some((segment) => /%2f/iu.test(segment))) return false;
  if (GITHUB_WEB_HOSTS.has(host) && segments[0] === "user-attachments") return true;
  const repository =
    host === "api.github.com"
      ? segments[0] === "repos"
        ? segments.slice(1, 3)
        : []
      : host === "media.githubusercontent.com"
        ? segments[0] === "media"
          ? segments.slice(1, 3)
          : []
        : GITHUB_WEB_HOSTS.has(host) || host === "raw.githubusercontent.com"
          ? segments.slice(0, 2)
          : [];
  if (repository.length < 2) return false;
  const expected = repositoryFromContext(origin ?? undefined);
  return expected !== null && expected === `github.com/${repository.join("/")}`.toLowerCase();
}

/**
 * Fork F06: whether a GitHub upload may be rendered in `owner/name` with the github.com credential
 * to obtain its signed URL. Only the exact github.com origin repository qualifies.
 */
export function originAdmitsGitHubMediaRepository(
  origin: SourceControlProvider.SourceControlProviderContext | null | undefined,
  repository: string,
): boolean {
  const expected = repositoryFromContext(origin ?? undefined);
  return expected !== null && expected === `github.com/${repository}`.toLowerCase();
}
