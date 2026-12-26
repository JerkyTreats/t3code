import { SourceControlProviderKind } from "@t3tools/contracts/sourceControl";
import {
  isHostedGitRemoteUrl,
  originPushRedirectError,
  originRemoteTargetsMatch,
  originUrlConfigurationError,
} from "./originGitPolicy.ts";
import {
  SourceControlRepositoryError,
  type SourceControlRepositoryCloneUrls,
} from "@t3tools/contracts/sourceControl";
// oxlint-disable-next-line effecttsgo/node-builtin-import -- Effect FileSystem lacks directory-only rmdir(2) that refuses to unlink files or symlinks.
import * as NodeFSP from "node:fs/promises";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import { normalizeGitRemoteMutationTarget } from "@t3tools/shared/git";
import { sourceControlDefinitions } from "../sourceControl/sourceControlDefinitions.ts";
import {
  parseBitbucketDataCenterOriginRemote,
  parseBitbucketDataCenterPublicationTarget,
} from "@t3tools/source-control-bitbucket-data-center/shared/definition";
import {
  isOriginRemoteName,
  ORIGIN_REMOTE_NAME,
} from "@t3tools/source-control-core/server/fork/originOnlySourceControlPolicy";
import {
  azureDevOpsRepositoryTargetFromPublication,
  azureDevOpsRepositoryTargetFromRemoteUrl,
  type AzureDevOpsRepositoryTarget,
} from "@t3tools/source-control-core/server/fork/AzureDevOpsRepositoryTarget";
import type * as SourceControlProvider from "@t3tools/source-control-core/server/SourceControlProvider";
import type * as GitVcsDriver from "../vcs/GitVcsDriver.ts";

export function requireCloneProviderEndpoint(
  provider: SourceControlProviderKind,
  endpoint: string | undefined,
): Effect.Effect<string, SourceControlRepositoryError> {
  return endpoint?.trim()
    ? Effect.succeed(endpoint)
    : Effect.fail(
        new SourceControlRepositoryError({
          operation: "cloneRepository",
          provider,
          detail: "Choose the exact provider endpoint before cloning by repository path.",
        }),
      );
}

export function validateProviderEndpoint(input: {
  readonly operation: "lookupRepository" | "publishRepository";
  readonly provider: SourceControlProviderKind;
  readonly providerBaseUrl: string;
}): Effect.Effect<
  NonNullable<ReturnType<typeof sourceControlDefinitions.recognizeRemote>>,
  SourceControlRepositoryError
> {
  const providerBaseUrl = input.providerBaseUrl.trim();
  let parsed: URL;
  try {
    parsed = new URL(providerBaseUrl);
  } catch (cause) {
    return Effect.fail(
      new SourceControlRepositoryError({
        operation: input.operation,
        provider: input.provider,
        detail: "The selected provider endpoint is not a valid URL.",
        cause,
      }),
    );
  }

  if (
    (parsed.protocol !== "https:" && parsed.protocol !== "http:") ||
    parsed.username.length > 0 ||
    parsed.password.length > 0 ||
    parsed.search.length > 0 ||
    parsed.hash.length > 0
  ) {
    return Effect.fail(
      new SourceControlRepositoryError({
        operation: input.operation,
        provider: input.provider,
        detail:
          "The selected provider endpoint must be an HTTP URL without credentials or query data.",
      }),
    );
  }

  const detected = sourceControlDefinitions.recognizeRemote(providerBaseUrl);
  const host = parsed.hostname.toLowerCase();
  const isBitbucketCloudHost = host === "bitbucket.org" || host.endsWith(".bitbucket.org");
  const compatibleBitbucketDataCenterHost =
    input.provider === "bitbucket-data-center" &&
    detected?.kind === "bitbucket" &&
    !isBitbucketCloudHost;
  if (
    detected === null ||
    (detected.kind !== "unknown" &&
      detected.kind !== input.provider &&
      !compatibleBitbucketDataCenterHost)
  ) {
    return Effect.fail(
      new SourceControlRepositoryError({
        operation: input.operation,
        provider: input.provider,
        detail: "The selected provider endpoint does not match the selected provider.",
      }),
    );
  }

  return Effect.succeed({
    ...detected,
    kind: input.provider,
    baseUrl: providerBaseUrl.replace(/\/+$/u, ""),
  });
}

function parseRemoteUrls(
  stdout: string,
): ReadonlyArray<{ readonly name: string; readonly url: string }> {
  const remotes: Array<{ readonly name: string; readonly url: string }> = [];
  for (const line of stdout.split(/\r?\n/u)) {
    const match = /^(\S+)\s+(\S+)\s+\((?:fetch|push)\)$/u.exec(line.trim());
    if (match?.[1] && match[2]) remotes.push({ name: match[1], url: match[2] });
  }
  return remotes;
}

interface StandardPublicationRepositoryTarget {
  readonly kind: "standard";
  readonly host: string;
  readonly repository: string;
}

interface AzurePublicationRepositoryTarget {
  readonly kind: "azure-devops";
  readonly target: AzureDevOpsRepositoryTarget;
}

interface BitbucketDataCenterPublicationRepositoryTarget {
  readonly kind: "bitbucket-data-center";
  readonly transport: "http" | "ssh";
  readonly authority: string;
  readonly hostname: string;
  readonly port: string | null;
  readonly mount: string;
  readonly repository: string;
}

type PublicationRepositoryTarget =
  | StandardPublicationRepositoryTarget
  | AzurePublicationRepositoryTarget
  | BitbucketDataCenterPublicationRepositoryTarget;

function normalizeRepositoryPath(repository: string): string | null {
  const normalized = repository
    .trim()
    .replace(/^\/+|\/+$/gu, "")
    .replace(/\.git$/iu, "")
    .toLowerCase();
  return normalized.includes("/") ? normalized : null;
}

export function publicationRepositoryTarget(input: {
  readonly providerBaseUrl: string;
  readonly provider: SourceControlProviderKind;
  readonly repository: string;
}): PublicationRepositoryTarget | null {
  if (input.provider === "azure-devops") {
    const target = azureDevOpsRepositoryTargetFromPublication(input);
    return target === null ? null : { kind: "azure-devops", target };
  }

  if (input.provider === "bitbucket-data-center") {
    const parsed = parseBitbucketDataCenterPublicationTarget(input);
    return parsed === null
      ? null
      : {
          kind: "bitbucket-data-center",
          transport: "http",
          authority: parsed.authority,
          hostname: parsed.hostname,
          port: null,
          mount: parsed.mount,
          repository: parsed.canonicalRepository,
        };
  }

  const repository = normalizeRepositoryPath(input.repository);
  if (repository === null) return null;
  try {
    const endpoint = new URL(input.providerBaseUrl);
    const host =
      input.provider === "bitbucket" && endpoint.host.toLowerCase() === "api.bitbucket.org"
        ? "bitbucket.org"
        : endpoint.host.toLowerCase();
    return host.length > 0 ? { kind: "standard", host, repository } : null;
  } catch {
    return null;
  }
}

function remoteRepositoryTarget(input: {
  readonly remoteUrl: string;
  readonly provider: SourceControlProviderKind;
}): PublicationRepositoryTarget | null {
  if (!isHostedGitRemoteUrl(input.remoteUrl)) return null;

  if (input.provider === "azure-devops") {
    const target = azureDevOpsRepositoryTargetFromRemoteUrl(input.remoteUrl);
    return target === null ? null : { kind: "azure-devops", target };
  }

  if (input.provider === "bitbucket-data-center") {
    const parsed = parseBitbucketDataCenterOriginRemote(input.remoteUrl);
    if (parsed === null) return null;
    if (parsed.transport === "http") {
      return {
        kind: "bitbucket-data-center",
        transport: "http",
        authority: parsed.authority,
        hostname: parsed.hostname,
        port: null,
        mount: parsed.mount,
        repository: parsed.canonicalRepository,
      };
    }
    return {
      kind: "bitbucket-data-center",
      transport: "ssh",
      authority: `${parsed.hostname}:${parsed.port ?? "22"}`,
      hostname: parsed.hostname,
      port: parsed.port,
      mount: "",
      repository: parsed.canonicalRepository,
    };
  }

  const mutationTarget = normalizeGitRemoteMutationTarget(input.remoteUrl);
  const separator = mutationTarget.indexOf("/");
  if (separator < 0) return null;
  const rawHost = mutationTarget.slice(0, separator);
  const host =
    input.provider === "bitbucket" && rawHost === "api.bitbucket.org" ? "bitbucket.org" : rawHost;
  const repository = normalizeRepositoryPath(mutationTarget.slice(separator + 1));
  return host.length > 0 && repository !== null ? { kind: "standard", host, repository } : null;
}

function azureServiceKey(target: AzureDevOpsRepositoryTarget): string | null {
  try {
    const organization = new URL(target.organization);
    const hostname = organization.hostname.toLowerCase();
    const pathOrganization = organization.pathname.split("/").find((segment) => segment.length > 0);
    if (hostname === "dev.azure.com" && pathOrganization) {
      return organization.port.length > 0
        ? `${organization.host.toLowerCase()}/${pathOrganization.toLowerCase()}`
        : `azure/${pathOrganization.toLowerCase()}`;
    }
    if (hostname.endsWith(".visualstudio.com")) {
      const hostOrganization = hostname.slice(0, -".visualstudio.com".length);
      return hostOrganization.length > 0 && organization.port.length === 0
        ? `azure/${hostOrganization}`
        : organization.host.toLowerCase();
    }
    return null;
  } catch {
    return null;
  }
}

function normalizeVerifiedSshAuthority(value: string | null | undefined): string | null {
  const trimmed = value?.trim().toLowerCase() ?? "";
  if (trimmed.length === 0) return null;
  return trimmed.includes(":") ? trimmed : `${trimmed}:22`;
}

function publicationTargetMatchesRemote(
  publication: PublicationRepositoryTarget,
  remote: PublicationRepositoryTarget | null,
  verifiedSshAuthority?: string | null,
): boolean {
  if (remote === null || publication.kind !== remote.kind) return false;
  if (publication.kind === "standard" && remote.kind === "standard") {
    return publication.host === remote.host && publication.repository === remote.repository;
  }
  if (publication.kind === "azure-devops" && remote.kind === "azure-devops") {
    const publicationService = azureServiceKey(publication.target);
    return (
      publicationService !== null &&
      publicationService === azureServiceKey(remote.target) &&
      publication.target.project.toLowerCase() === remote.target.project.toLowerCase() &&
      publication.target.repository.toLowerCase() === remote.target.repository.toLowerCase()
    );
  }
  if (publication.kind === "bitbucket-data-center" && remote.kind === "bitbucket-data-center") {
    if (publication.repository !== remote.repository) return false;
    if (publication.transport === "http" && remote.transport === "http") {
      return publication.authority === remote.authority && publication.mount === remote.mount;
    }
    if (publication.transport === "ssh" && remote.transport === "ssh") {
      return publication.authority === remote.authority;
    }
    const httpTarget = publication.transport === "http" ? publication : remote;
    const sshTarget = publication.transport === "ssh" ? publication : remote;
    const verified = normalizeVerifiedSshAuthority(verifiedSshAuthority);
    if (verified !== null) {
      return sshTarget.authority === verified;
    }
    // Fail closed on unverified explicit SSH ports or distinct SSH hosts when endpoint discovery
    // did not verify an SSH authority.
    return sshTarget.hostname === httpTarget.hostname && sshTarget.port === null;
  }
  return false;
}

export function validateRepositoryCloneUrls(input: {
  readonly operation: "lookupRepository" | "publishRepository";
  readonly provider: SourceControlProviderKind;
  readonly requestedTarget: PublicationRepositoryTarget;
  readonly urls: SourceControlRepositoryCloneUrls;
  readonly verifiedSshAuthority?: string | null;
}): Effect.Effect<SourceControlRepositoryCloneUrls, SourceControlRepositoryError> {
  const returnedTargets = [input.urls.url, input.urls.sshUrl].map((remoteUrl) =>
    remoteRepositoryTarget({ remoteUrl, provider: input.provider }),
  );
  if (
    returnedTargets.every((target) =>
      publicationTargetMatchesRemote(input.requestedTarget, target, input.verifiedSshAuthority),
    )
  ) {
    return Effect.succeed(input.urls);
  }

  return Effect.fail(
    new SourceControlRepositoryError({
      operation: input.operation,
      provider: input.provider,
      detail:
        "The provider returned clone URLs that do not match the selected provider endpoint and repository.",
    }),
  );
}

/**
 * Fork F06: verifies that a pre-existing `origin` remote matches one of the validated clone URLs
 * returned by the selected provider (preserving exact host, port, and case-sensitive mount) before
 * pushing to it.
 */
export function verifyExistingOriginMatchesValidatedCloneUrls(input: {
  readonly operation?: "publishRepository" | "cloneRepository";
  readonly provider: SourceControlProviderKind;
  readonly existingOriginUrl: string;
  readonly existingOriginPushUrls?: ReadonlyArray<string>;
  readonly urls: SourceControlRepositoryCloneUrls;
}): Effect.Effect<void, SourceControlRepositoryError> {
  const validatedTargets = [input.urls.url, input.urls.sshUrl].map((remoteUrl) =>
    remoteRepositoryTarget({ remoteUrl, provider: input.provider }),
  );
  const urlMatchesValidated = (remoteUrl: string): boolean => {
    const target = remoteRepositoryTarget({ remoteUrl, provider: input.provider });
    return (
      target !== null &&
      validatedTargets.some((candidate) => {
        if (candidate === null || candidate.kind !== target.kind) return false;
        if (candidate.kind === "bitbucket-data-center" && target.kind === "bitbucket-data-center") {
          if (candidate.transport !== target.transport) return false;
          return publicationTargetMatchesRemote(candidate, target);
        }
        return publicationTargetMatchesRemote(candidate, target);
      })
    );
  };
  const effectiveUrls = [input.existingOriginUrl, ...(input.existingOriginPushUrls ?? [])];
  if (effectiveUrls.every(urlMatchesValidated)) return Effect.void;
  const operation = input.operation ?? "publishRepository";
  return Effect.fail(
    new SourceControlRepositoryError({
      operation,
      provider: input.provider,
      detail:
        operation === "cloneRepository"
          ? "Origin-only policy rejected clone because the effective clone URL does not match the verified repository clone endpoints."
          : "Origin-only policy rejected publication because the existing origin does not match the verified repository clone endpoints.",
    }),
  );
}

/**
 * Fork F06: verifies a provider-backed clone URL in the destination repository's `GIT_DIR` and
 * `remote.origin.url` config context (zero network I/O) before `git clone` runs.
 */
export const verifyEffectiveCloneUrlForPreparedRepository = Effect.fn(
  "OriginPublicationPolicy.verifyEffectiveCloneUrlForPreparedRepository",
)(function* (
  git: Pick<GitVcsDriver.GitVcsDriver["Service"], "execute">,
  fileSystem: Pick<FileSystem.FileSystem, "makeDirectory">,
  path: Pick<Path.Path, "dirname" | "join">,
  input: {
    readonly destinationPath: string;
    readonly provider: SourceControlProviderKind;
    readonly cloneUrl: string;
    readonly urls: SourceControlRepositoryCloneUrls;
    readonly env?: NodeJS.ProcessEnv;
  },
) {
  const normalizedCloneUrl = input.cloneUrl.replace(/^([a-z][a-z0-9+.-]*:\/\/[^/?#]+)\?/i, "$1/?");
  // Acquire directory ownership atomically via non-recursive mkdir so a concurrent creator's
  // existing directory is never mistaken for ours, and remove only an empty directory we created
  // via POSIX rmdir(2) so a replacement file or symlink cannot be unlinked.
  const createdDestination = yield* fileSystem
    .makeDirectory(input.destinationPath, { recursive: false })
    .pipe(
      Effect.as(true),
      Effect.catchIf(
        (cause) => cause.reason._tag === "AlreadyExists",
        () => Effect.succeed(false),
      ),
      Effect.mapError(
        (cause) =>
          new SourceControlRepositoryError({
            operation: "cloneRepository",
            provider: input.provider,
            detail:
              "Origin-only policy could not prepare the clone destination context before cloning.",
            cause,
          }),
      ),
    );
  const resolved = yield* git
    .execute({
      operation: "OriginPublicationPolicy.effectiveCloneUrl",
      cwd: path.dirname(input.destinationPath),
      args: [
        "-c",
        `remote.origin.url=${normalizedCloneUrl}`,
        "ls-remote",
        "--get-url",
        "--",
        normalizedCloneUrl,
      ],
      timeoutMs: 5_000,
      maxOutputBytes: 64 * 1024,
      env: {
        ...input.env,
        GIT_DIR: path.join(input.destinationPath, ".git"),
      },
    })
    .pipe(
      Effect.ensuring(
        createdDestination
          ? Effect.tryPromise({
              try: () => NodeFSP.rmdir(input.destinationPath),
              catch: () => undefined,
            }).pipe(Effect.ignore)
          : Effect.void,
      ),
      Effect.mapError(
        (cause) =>
          new SourceControlRepositoryError({
            operation: "cloneRepository",
            provider: input.provider,
            detail:
              "Origin-only policy could not verify the effective Git clone destination before cloning.",
            cause,
          }),
      ),
    );
  const effectiveUrl = resolved.stdout.trim();
  if (resolved.stdoutTruncated || effectiveUrl.length === 0 || effectiveUrl.includes("\n")) {
    return yield* new SourceControlRepositoryError({
      operation: "cloneRepository",
      provider: input.provider,
      detail: "Origin-only policy requires an unambiguous hosted clone destination before cloning.",
    });
  }
  yield* verifyExistingOriginMatchesValidatedCloneUrls({
    operation: "cloneRepository",
    provider: input.provider,
    existingOriginUrl: effectiveUrl,
    urls: input.urls,
  });
});

/**
 * Fork F06: reads live effective fetch and push URLs for `origin` (after Git applies any
 * `url.*.insteadOf` or `url.*.pushInsteadOf` rewrites) and verifies they remain unambiguous,
 * mutually consistent, and bound to the provider's validated clone endpoints.
 */
export const verifyLiveOriginMatchesValidatedCloneUrls = Effect.fn(
  "OriginPublicationPolicy.verifyLiveOriginMatchesValidatedCloneUrls",
)(function* (
  git: Pick<GitVcsDriver.GitVcsDriver["Service"], "execute">,
  input: {
    readonly cwd: string;
    readonly provider: SourceControlProviderKind;
    readonly urls: SourceControlRepositoryCloneUrls;
  },
) {
  const fetchResult = yield* git.execute({
    operation: "OriginPublicationPolicy.liveFetchUrls",
    cwd: input.cwd,
    args: ["remote", "get-url", "--all", ORIGIN_REMOTE_NAME],
    timeoutMs: 5_000,
    maxOutputBytes: 64 * 1024,
  });
  const pushResult = yield* git.execute({
    operation: "OriginPublicationPolicy.livePushUrls",
    cwd: input.cwd,
    args: ["remote", "get-url", "--push", "--all", ORIGIN_REMOTE_NAME],
    allowNonZeroExit: true,
    timeoutMs: 5_000,
    maxOutputBytes: 64 * 1024,
  });
  if (fetchResult.stdoutTruncated || pushResult.stdoutTruncated) {
    return yield* new SourceControlRepositoryError({
      operation: "publishRepository",
      provider: input.provider,
      detail: "Origin-only policy requires an unambiguous origin fetch URL.",
    });
  }
  const configError = originUrlConfigurationError(
    fetchResult.stdout,
    pushResult.exitCode === 0 ? pushResult.stdout : "",
  );
  if (configError !== null) {
    return yield* new SourceControlRepositoryError({
      operation: "publishRepository",
      provider: input.provider,
      detail: configError,
    });
  }
  const fetchUrls = fetchResult.stdout
    .split(/\r?\n/u)
    .map((url) => url.trim())
    .filter((url) => url.length > 0);
  const pushUrls = pushResult.stdout
    .split(/\r?\n/u)
    .map((url) => url.trim())
    .filter((url) => url.length > 0);
  const firstFetch = fetchUrls[0];
  if (
    !firstFetch ||
    pushUrls.length === 0 ||
    fetchUrls.some(
      (url) => !originRemoteTargetsMatch(firstFetch, url, { provider: input.provider }),
    ) ||
    pushUrls.some((url) => !originRemoteTargetsMatch(firstFetch, url, { provider: input.provider }))
  ) {
    return yield* new SourceControlRepositoryError({
      operation: "publishRepository",
      provider: input.provider,
      detail:
        "Origin-only policy rejected publication because the existing origin does not match the verified repository clone endpoints.",
    });
  }
  yield* verifyExistingOriginMatchesValidatedCloneUrls({
    provider: input.provider,
    existingOriginUrl: firstFetch,
    existingOriginPushUrls: [...fetchUrls.slice(1), ...pushUrls],
    urls: input.urls,
  });
});

/**
 * An HTTPS clone retry after a refused SSH clone must name the same repository target as the
 * original clone URL, and a looked-up repository's validated HTTPS URL when one exists. A retry
 * URL that would leave that target is refused rather than cloned.
 */
export function originCloneRetryUrl(input: {
  readonly provider: SourceControlProviderKind;
  readonly cloneUrl: string;
  readonly retryUrl: string | null;
  readonly validatedHttpsUrl: string | null;
  readonly validatedSshUrl?: string | null;
}): string | null {
  if (input.retryUrl === null) return null;
  // A clone by URL names no provider; the URL's own provider spells its repository target, so
  // an Azure SSH URL and its HTTPS rewrite compare as the same repository.
  const provider =
    input.provider === "unknown"
      ? (sourceControlDefinitions.recognizeRemote(input.cloneUrl)?.kind ?? input.provider)
      : input.provider;
  const original = remoteRepositoryTarget({ remoteUrl: input.cloneUrl, provider });
  const retry = remoteRepositoryTarget({ remoteUrl: input.retryUrl, provider });
  if (original === null || retry === null) return null;
  if (input.validatedHttpsUrl !== null) {
    const validated = remoteRepositoryTarget({
      remoteUrl: input.validatedHttpsUrl,
      provider,
    });
    if (validated === null || !publicationTargetMatchesRemote(validated, retry)) return null;
    // Admit the exact validated SSH -> HTTPS pair returned together by lookupRepository (including
    // verified Bitbucket Data Center separate SSH hosts/ports), while keeping unverified direct
    // retries strictly bound to publicationTargetMatchesRemote.
    if (
      input.validatedSshUrl != null &&
      input.cloneUrl === input.validatedSshUrl &&
      input.retryUrl === input.validatedHttpsUrl
    ) {
      const validatedSsh = remoteRepositoryTarget({
        remoteUrl: input.validatedSshUrl,
        provider,
      });
      if (
        validatedSsh !== null &&
        validatedSsh.kind === original.kind &&
        publicationTargetMatchesRemote(validatedSsh, original) &&
        validatedSsh.kind === validated.kind &&
        (validatedSsh.kind === "azure-devops"
          ? validated.kind === "azure-devops" &&
            validatedSsh.target.repository.toLowerCase() ===
              validated.target.repository.toLowerCase()
          : validated.kind !== "azure-devops" && validatedSsh.repository === validated.repository)
      ) {
        return input.retryUrl;
      }
      return null;
    }
  }
  if (!publicationTargetMatchesRemote(original, retry)) return null;
  return input.retryUrl;
}

export function exactRepositorySelector(target: PublicationRepositoryTarget): string {
  return target.kind === "azure-devops" ? target.target.repository : target.repository;
}

function providerContextFromOrigin(input: {
  readonly provider: SourceControlProviderKind;
  readonly originUrl: string;
}): SourceControlProvider.SourceControlProviderContext | null {
  const detected = sourceControlDefinitions.recognizeRemote(input.originUrl);
  if (detected === null || (detected.kind !== "unknown" && detected.kind !== input.provider)) {
    return null;
  }
  return {
    provider: { ...detected, kind: input.provider },
    remoteName: ORIGIN_REMOTE_NAME,
    remoteUrl: input.originUrl,
  };
}

export const preflightPublication = Effect.fn("OriginPublicationPolicy.preflightPublication")(
  function* (
    git: Pick<GitVcsDriver.GitVcsDriver["Service"], "execute" | "readConfigValue">,
    input: {
      readonly cwd: string;
      readonly remoteName?: string | undefined;
      readonly provider: SourceControlProviderKind;
    },
    requestedTarget: PublicationRepositoryTarget,
    options?: { readonly verifiedSshAuthority?: string | null },
  ) {
    const providerKind = input.provider;
    const requestedRemoteName = input.remoteName?.trim() || ORIGIN_REMOTE_NAME;
    if (!isOriginRemoteName(requestedRemoteName)) {
      return yield* new SourceControlRepositoryError({
        operation: "publishRepository",
        provider: providerKind,
        detail: "Origin-only policy permits publishing only through the origin remote.",
      });
    }

    const branchResult = yield* git.execute({
      operation: "OriginPublicationPolicy.branch",
      cwd: input.cwd,
      args: ["branch", "--show-current"],
      timeoutMs: 5_000,
      maxOutputBytes: 64 * 1024,
    });
    const globalRedirect = yield* git.readConfigValue(input.cwd, "remote.pushDefault");
    const branchName = branchResult.stdout.trim();
    const branchRedirect = branchName
      ? yield* git.readConfigValue(input.cwd, `branch.${branchName}.pushRemote`)
      : null;
    const redirectError = originPushRedirectError(branchRedirect ?? "", globalRedirect ?? "");
    if (redirectError)
      return yield* new SourceControlRepositoryError({
        operation: "publishRepository",
        provider: providerKind,
        detail: redirectError,
      });

    let existingOriginUrl = yield* git.readConfigValue(input.cwd, "remote.origin.url");
    if (existingOriginUrl !== null) {
      const live = yield* git.execute({
        operation: "OriginPublicationPolicy.fetchUrls",
        cwd: input.cwd,
        args: ["remote", "get-url", "--all", ORIGIN_REMOTE_NAME],
        timeoutMs: 5_000,
        maxOutputBytes: 64 * 1024,
      });
      const fetchUrls = live.stdout.trim().split(/\r?\n/u).filter(Boolean);
      if (
        live.stdoutTruncated ||
        !fetchUrls[0] ||
        fetchUrls.some(
          (url) => !originRemoteTargetsMatch(fetchUrls[0]!, url, { provider: providerKind }),
        )
      )
        return yield* new SourceControlRepositoryError({
          operation: "publishRepository",
          provider: providerKind,
          detail: "Origin-only policy requires an unambiguous origin fetch URL.",
        });
      existingOriginUrl = fetchUrls[0];
    }
    if (existingOriginUrl === null) {
      const remoteNamesResult = yield* git.execute({
        operation: "SourceControlRepositoryService.publishRepository.preflightRemoteNames",
        cwd: input.cwd,
        args: ["remote"],
        timeoutMs: 5_000,
        maxOutputBytes: 64 * 1024,
      });
      const originRemoteNameOccupied = remoteNamesResult.stdout
        .split(/\r?\n/u)
        .some((remoteName) => isOriginRemoteName(remoteName));
      if (originRemoteNameOccupied) {
        return yield* new SourceControlRepositoryError({
          operation: "publishRepository",
          provider: providerKind,
          detail:
            "Origin-only policy rejected publication because origin exists without a usable fetch URL.",
        });
      }

      const remoteResult = yield* git.execute({
        operation: "SourceControlRepositoryService.publishRepository.preflightRemotes",
        cwd: input.cwd,
        args: ["remote", "-v"],
        timeoutMs: 5_000,
        maxOutputBytes: 64 * 1024,
      });
      const conflictingRemote = parseRemoteUrls(remoteResult.stdout).find(
        (remote) =>
          !isOriginRemoteName(remote.name) &&
          publicationTargetMatchesRemote(
            requestedTarget,
            remoteRepositoryTarget({ remoteUrl: remote.url, provider: providerKind }),
            options?.verifiedSshAuthority,
          ),
      );
      if (conflictingRemote) {
        return yield* new SourceControlRepositoryError({
          operation: "publishRepository",
          provider: providerKind,
          detail:
            "Origin-only policy rejected publication because the requested repository is already configured through a non-origin remote.",
        });
      }
    }
    const existingOriginPushUrls =
      existingOriginUrl === null
        ? []
        : yield* git
            .execute({
              operation: "SourceControlRepositoryService.publishRepository.originPushUrls",
              cwd: input.cwd,
              args: ["remote", "get-url", "--push", "--all", ORIGIN_REMOTE_NAME],
              allowNonZeroExit: true,
              timeoutMs: 5_000,
              maxOutputBytes: 64 * 1024,
            })
            .pipe(
              Effect.map((result) =>
                result.exitCode === 0 && !result.stdoutTruncated
                  ? result.stdout
                      .split(/\r?\n/u)
                      .map((url) => url.trim())
                      .filter((url) => url.length > 0)
                  : [],
              ),
            );
    const existingOriginTarget =
      existingOriginUrl === null
        ? null
        : remoteRepositoryTarget({ remoteUrl: existingOriginUrl, provider: providerKind });
    const existingOriginContext =
      existingOriginUrl === null
        ? null
        : providerContextFromOrigin({ provider: providerKind, originUrl: existingOriginUrl });
    if (
      existingOriginUrl !== null &&
      (!publicationTargetMatchesRemote(
        requestedTarget,
        existingOriginTarget,
        options?.verifiedSshAuthority,
      ) ||
        existingOriginContext === null)
    ) {
      return yield* new SourceControlRepositoryError({
        operation: "publishRepository",
        provider: providerKind,
        detail:
          "Origin-only policy rejected publication because the existing origin does not match the selected provider endpoint and repository.",
      });
    }
    if (
      existingOriginUrl !== null &&
      (existingOriginPushUrls.length === 0 ||
        existingOriginPushUrls.some(
          (url) => !originRemoteTargetsMatch(existingOriginUrl, url, { provider: providerKind }),
        ))
    ) {
      return yield* new SourceControlRepositoryError({
        operation: "publishRepository",
        provider: providerKind,
        detail:
          "Origin-only policy rejected origin because its push URL differs from its fetch URL.",
      });
    }
    return {
      existingOriginUrl,
      existingOriginPushUrls,
      existingOriginTarget,
      existingOriginContext,
    };
  },
);
