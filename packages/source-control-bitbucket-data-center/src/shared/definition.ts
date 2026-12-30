import { TrimmedString } from "@t3tools/contracts/baseSchemas";
import { makeProviderSettingsSchema } from "@t3tools/contracts/settings";
import { SettingsSecretValue } from "@t3tools/contracts/settingsSecretValue";
import { SourceControlProviderKind } from "@t3tools/contracts/sourceControl";
import {
  buildCommitUrl,
  changeRequestUrlBelow,
  type ChangeRequestHostIdentity,
  type ChangeRequestLink,
  type ChangeRequestProjectIdentity,
  type CommitLink,
  defineSourceControl,
  parseGitRemoteHost,
  type ParsedChangeRequestUrl,
  projectChangeRequestHost,
} from "@t3tools/source-control-core/shared/definition";
import { decodeGitRemotePathSeparators } from "@t3tools/shared/git";
import { isSshRemoteUrl } from "@t3tools/shared/sourceControl";
import { parseUrl } from "@t3tools/shared/url";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { icon } from "./icon.ts";
import {
  canonicalRepositoryName,
  httpCloneUrl,
  normalizeMountPath,
  parseHttpClonePath,
  parseRepositoryPath,
  parseTwoSegmentPath,
  parseWebPath,
  type RepositoryAddress,
  repositoryName,
  repositoryWebPath,
} from "./repositoryAddress.ts";

const KIND = SourceControlProviderKind.make("bitbucket-data-center");
const CHANGE_REQUEST_PAGE = /^\/pull-requests\/(\d+)(?:\/|$)/u;
const COMMIT_PAGE = /^\/(?:commits|pull-requests\/\d+\/commits)\/([0-9a-f]{40}|[0-9a-f]{64})\/?$/iu;
const KEY = /^([^/]+)(\/.+)$/u;
const SAFE_SHELL_URL = /^https?:\/\/[A-Za-z0-9.:[\]_~/%-]+$/u;
const PLAIN_USER_NAME = /^[A-Za-z0-9._-]+$/u;

export const settings = makeProviderSettingsSchema(
  {
    serverUrl: TrimmedString.pipe(
      Schema.withDecodingDefault(Effect.succeed("")),
      Schema.annotateKey({
        title: "Server URL",
        description: "The address you open Bitbucket at, including any path below the host.",
        providerSettingsForm: { placeholder: "https://bitbucket.example.com" },
      }),
    ),
    accessToken: SettingsSecretValue.pipe(
      Schema.withDecodingDefault(Effect.succeed("")),
      Schema.annotateKey({
        title: "HTTP access token",
        description:
          "Create it in Bitbucket under Manage account → HTTP access tokens, with write access to repositories.",
        providerSettingsForm: { control: "password" },
      }),
    ),
  },
  { order: ["serverUrl", "accessToken"] },
);
export type BitbucketDataCenterSettings = typeof settings.Type;

/** `bitbucket.org` is Bitbucket Cloud, which has another API. */
function namesBitbucket(hostname: string): boolean {
  const labels = hostname.toLowerCase().split(".");
  return labels.includes("bitbucket") && labels.slice(-2).join(".") !== "bitbucket.org";
}

function httpUrl(value: string | undefined): URL | null {
  const url = parseUrl(value ?? "");
  return url?.protocol === "https:" || url?.protocol === "http:" ? url : null;
}

/** The repository's browser URL, which the server resolves from the configured server URL. */
function resolvedWeb(identity: ChangeRequestHostIdentity) {
  const url = httpUrl(identity?.webUrl);
  const repository = url && parseWebPath(url.pathname);
  return url && repository ? { host: url.host.toLowerCase(), repository } : null;
}

/** A server's identity includes its port, which only its web URL or an HTTP remote names. */
function changeRequestHost(identity: ChangeRequestHostIdentity): string {
  return (
    resolvedWeb(identity)?.host ??
    httpUrl(identity?.locator?.remoteUrl)?.host.toLowerCase() ??
    projectChangeRequestHost(identity, KIND)
  );
}

/**
 * One key for the browser, HTTP and SSH spellings. Unless the host is known or named after
 * Bitbucket, only a path that starts with `/projects/` or `/users/` counts: GitLab reserves both as
 * top-level names, but allows them, and `scm`, as groups further down.
 */
function canonicalRepositoryKey(key: string, known = false): string | null {
  const [, host = "", path = ""] = KEY.exec(key) ?? [];
  const page = parseWebPath(path);
  const repository =
    known || namesBitbucket(host)
      ? (page ?? parseHttpClonePath(path))
      : page?.mount === ""
        ? page
        : null;
  return repository === null ? null : `${host}/${canonicalRepositoryName(repository)}`;
}

function parseChangeRequestUrl(url: URL): ParsedChangeRequestUrl | null {
  if (url.protocol !== "https:" && url.protocol !== "http:") return null;
  if (url.username !== "" || url.password !== "") return null;
  const page = parseWebPath(url.pathname);
  const number = Number(CHANGE_REQUEST_PAGE.exec(page?.rest ?? "")?.[1]);
  const mount = page === null ? "" : normalizeMountPath(page.mount);
  return page && Number.isSafeInteger(number) && number > 0
    ? {
        host: url.hostname.toLowerCase(),
        authority: url.host.toLowerCase(),
        ...(mount === "" ? {} : { mount }),
        repository: canonicalRepositoryName(page),
        number,
        repositoryUrl: `${url.origin}${page.webPath}`,
      }
    : null;
}

export type BitbucketDataCenterOriginRemote =
  | {
      readonly transport: "http";
      readonly authority: string;
      readonly hostname: string;
      readonly mount: string;
      readonly repository: RepositoryAddress;
      readonly repositoryName: string;
      readonly canonicalRepository: string;
    }
  | {
      readonly transport: "ssh";
      readonly hostname: string;
      readonly port: string | null;
      readonly repository: RepositoryAddress;
      readonly repositoryName: string;
      readonly canonicalRepository: string;
    };

/**
 * Cohesive Bitbucket Data Center F06 origin remote parser shared across client admission,
 * server remote recognition, and MCP/thread link validation.
 */
export function parseBitbucketDataCenterOriginRemote(
  remoteUrl: string,
): BitbucketDataCenterOriginRemote | null {
  const trimmed = remoteUrl.trim();
  if (trimmed.length === 0) return null;

  if (isSshRemoteUrl(trimmed)) {
    const hostname = parseGitRemoteHost(trimmed)?.hostname.toLowerCase();
    if (!hostname) return null;
    const url = /^ssh:\/\//iu.test(trimmed)
      ? parseUrl(decodeGitRemotePathSeparators(trimmed))
      : null;
    const colon = trimmed.indexOf(":");
    const path = url === null ? (colon > 0 ? trimmed.slice(colon + 1) : null) : url.pathname;
    const repository = path === null ? null : parseTwoSegmentPath(path);
    if (repository === null) return null;
    return {
      transport: "ssh",
      hostname,
      port: url?.port || null,
      repository,
      repositoryName: repositoryName(repository),
      canonicalRepository: canonicalRepositoryName(repository),
    };
  }

  const remote = httpUrl(trimmed);
  if (remote === null) return null;
  const repository = parseHttpClonePath(remote.pathname) ?? parseWebPath(remote.pathname);
  if (repository === null) return null;
  return {
    transport: "http",
    authority: remote.host.toLowerCase(),
    hostname: remote.hostname.toLowerCase(),
    mount: normalizeMountPath(repository.mount),
    repository,
    repositoryName: repositoryName(repository),
    canonicalRepository: canonicalRepositoryName(repository),
  };
}

/** Native Bitbucket Data Center `PROJECT/slug` selector derived from an origin remote URL. */
export function bitbucketDataCenterOriginRepository(remoteUrl: string): string | null {
  return parseBitbucketDataCenterOriginRemote(remoteUrl)?.repositoryName ?? null;
}

/** Normalized Bitbucket Data Center publication target from a web endpoint URL and repository path. */
export function parseBitbucketDataCenterPublicationTarget(input: {
  readonly providerBaseUrl: string;
  readonly repository: string;
}): {
  readonly authority: string;
  readonly hostname: string;
  readonly mount: string;
  readonly canonicalRepository: string;
} | null {
  const parsedRepo = parseRepositoryPath(input.repository);
  if (parsedRepo === null) return null;
  const endpoint = httpUrl(input.providerBaseUrl);
  if (endpoint === null || endpoint.username !== "" || endpoint.password !== "") return null;
  const authority = endpoint.host.toLowerCase();
  const hostname = endpoint.hostname.toLowerCase();
  if (authority.length === 0 || hostname.length === 0) return null;
  return {
    authority,
    hostname,
    mount: normalizeMountPath(endpoint.pathname),
    canonicalRepository: canonicalRepositoryName(parsedRepo),
  };
}

function expectedLinkMount(link: ChangeRequestLink | CommitLink): string {
  if (link.mount !== undefined) return normalizeMountPath(link.mount);
  if ("repositoryUrl" in link && typeof link.repositoryUrl === "string") {
    const parsed = httpUrl(link.repositoryUrl);
    const repository = parsed && parseWebPath(parsed.pathname);
    if (repository !== null) return normalizeMountPath(repository.mount);
  }
  return "";
}

/**
 * Fork F06: validates that a projected Bitbucket Data Center identity's `canonicalKey` (and
 * optional `webUrl`) agrees with its exact `origin` remote URL across HTTP `/scm/` mounts and
 * server-refined SSH authorities.
 */
export function bitbucketDataCenterExpectedCanonicalKeyMatches(input: {
  readonly remoteUrl: string;
  readonly canonicalKey: string;
  readonly webUrl?: string | undefined;
}): boolean {
  const parsed = parseBitbucketDataCenterOriginRemote(input.remoteUrl);
  if (parsed === null) return false;
  const expectedKey = input.canonicalKey.trim().toLowerCase();
  if (parsed.transport === "http") {
    if (input.webUrl !== undefined) {
      const web = httpUrl(input.webUrl);
      if (web === null || web.username !== "" || web.password !== "") return false;
      const webRepository = parseWebPath(web.pathname);
      if (
        webRepository === null ||
        web.host.toLowerCase() !== parsed.authority ||
        normalizeMountPath(webRepository.mount) !== parsed.mount ||
        canonicalRepositoryName(webRepository) !== parsed.canonicalRepository
      ) {
        return false;
      }
    }
    return expectedKey === `${parsed.hostname}/${parsed.canonicalRepository}`;
  }
  if (input.webUrl !== undefined) {
    const web = httpUrl(input.webUrl);
    if (web === null || web.username !== "" || web.password !== "") return false;
    const webRepository = parseWebPath(web.pathname);
    if (
      webRepository === null ||
      canonicalRepositoryName(webRepository) !== parsed.canonicalRepository
    ) {
      return false;
    }
    return expectedKey === `${web.hostname.toLowerCase()}/${parsed.canonicalRepository}`;
  }
  return parsed.port === null && expectedKey === `${parsed.hostname}/${parsed.canonicalRepository}`;
}

/**
 * Fork F06: membership and host-read admission require the checkout's exact origin locator,
 * preserving host, port, case-sensitive installation mount path, and repository identity across
 * Bitbucket Data Center HTTP and SSH forms.
 */
function originAdmitsBitbucketDataCenterChangeRequest(
  identity: ChangeRequestProjectIdentity,
  link: ChangeRequestLink | CommitLink,
): boolean {
  if (identity.locator?.remoteName !== "origin") return false;
  const parsedRemote = parseBitbucketDataCenterOriginRemote(identity.locator.remoteUrl);
  if (parsedRemote === null) return false;
  const expectedAuthority = (link.authority ?? link.host).toLowerCase();
  const expectedRepository = link.repository.toLowerCase();
  const expectedMount = expectedLinkMount(link);

  if (parsedRemote.canonicalRepository !== expectedRepository) return false;

  if (parsedRemote.transport === "ssh") {
    if (identity.webUrl) {
      const web = httpUrl(identity.webUrl);
      if (web === null || web.username !== "" || web.password !== "") return false;
      const webRepository = parseWebPath(web.pathname);
      if (webRepository === null) return false;
      const sameHost = web.hostname.toLowerCase() === parsedRemote.hostname;
      // Verified Bitbucket Data Center refinement bridges an explicit SSH port or separate SSH
      // hostname to its configured web authority; unrefined identities cannot cross hostnames.
      if (!sameHost && identity.provider !== KIND) return false;
      return (
        web.host.toLowerCase() === expectedAuthority &&
        normalizeMountPath(webRepository.mount) === expectedMount &&
        canonicalRepositoryName(webRepository) === parsedRemote.canonicalRepository
      );
    }
    // Fail closed on any unverified explicit SSH port when no verified webUrl is present.
    return (
      parsedRemote.port === null &&
      expectedMount === "" &&
      parsedRemote.hostname === expectedAuthority
    );
  }

  return parsedRemote.authority === expectedAuthority && parsedRemote.mount === expectedMount;
}

/** The repository's browser URL, from an HTTP remote when the server has not resolved one. */
function repositoryWebUrl(input: {
  readonly host: string;
  readonly repository: string;
  readonly remoteUrl?: string | undefined;
  readonly webUrl?: string | undefined;
}): string | null {
  if (input.webUrl) return input.webUrl;
  const repository = parseRepositoryPath(input.repository);
  if (repository === null) return null;
  const remote = httpUrl(input.remoteUrl);
  const onHost =
    remote !== null && [remote.host, remote.hostname].includes(input.host.toLowerCase());
  const mount = onHost ? (parseHttpClonePath(remote.pathname)?.mount ?? "") : repository.mount;
  return `${onHost ? remote.origin : `https://${input.host}`}${repositoryWebPath({ ...repository, mount })}`;
}

export const definition = defineSourceControl({
  kind: KIND,
  label: "Bitbucket Data Center",
  pickerLabel: "Bitbucket Data Center",
  edition: "Data Center",
  icon,
  searchKeywords: ["stash", "bitbucket server", "self-hosted"],
  changeRequest: {
    shortLabel: "PR",
    shortLabelWithArticle: "a PR",
    singular: "pull request",
    plural: "pull requests",
  },
  repositoryPathHint: "PROJECT/repository",
  // Every server is self-hosted.
  publicHost: null,
  publishDescription: "Your Bitbucket server",
  publishHost: (signedInHost) => signedInHost ?? "your server",
  // Everyone may own repositories in their personal project, whose key is the user's slug.
  newRepositoryOwner: (account) =>
    account && PLAIN_USER_NAME.test(account) ? { owner: `~${account.toLowerCase()}` } : null,
  defaultCloneTransport: "ssh",
  changeRequestUrl: ({ number, ...input }) => {
    const webUrl = repositoryWebUrl(input);
    return webUrl === null ? null : changeRequestUrlBelow(webUrl, `pull-requests/${number}`);
  },
  parseChangeRequestUrl,
  commitUrl: (input) => {
    const webUrl = repositoryWebUrl(input);
    return webUrl === null ? null : buildCommitUrl({ ...input, webUrl }, "commits");
  },
  parseCommitUrl: (url) => {
    if (url.protocol !== "https:" && url.protocol !== "http:") return null;
    if (url.username !== "" || url.password !== "") return null;
    const page = parseWebPath(url.pathname);
    const sha = COMMIT_PAGE.exec(page?.rest ?? "")?.[1];
    const mount = page === null ? "" : normalizeMountPath(page.mount);
    return page && sha
      ? {
          host: url.hostname.toLowerCase(),
          authority: url.host.toLowerCase(),
          ...(mount === "" ? {} : { mount }),
          repository: canonicalRepositoryName(page),
          sha: sha.toLowerCase(),
        }
      : null;
  },
  // Git cannot clone the browser's address, so this is the HTTP clone URL.
  repositoryUrlFromPage: httpCloneUrl,
  changeRequestUrlFromReferenceAutolink: () => null,
  changeRequestActions: new Set([
    "merge",
    "ready",
    "draft",
    "close",
    "reopen",
    "delete-branch",
    "update-branch",
    "enable-auto-merge",
    "disable-auto-merge",
  ] as const),
  // Bitbucket has no checkout CLI, but it publishes each open pull request's head as a ref.
  checkoutCommand: ({ number, repositoryUrl }) => {
    const url = httpUrl(repositoryUrl ?? undefined);
    const clone = url && httpCloneUrl(url);
    return clone && SAFE_SHELL_URL.test(clone)
      ? `git fetch '${clone}' refs/pull-requests/${number}/from && git checkout -B pr/${number} FETCH_HEAD`
      : null;
  },
  // A page is found by the user's slug, which equals a plain name in lower case.
  authorProfileUrl: ({ login }, repositoryUrl) => {
    const url = httpUrl(repositoryUrl);
    const repository = url && parseWebPath(url.pathname);
    return url && repository && PLAIN_USER_NAME.test(login)
      ? `${url.origin}${repository.mount}/users/${login.toLowerCase()}`
      : null;
  },
  hardLineBreaks: true,
  githubEmoji: true,
  reviewSummaryRequired: () => false,
  checkoutCommandArgument: () => null,
  isChangeRequestReference: (reference) => {
    const url = parseUrl(reference);
    return url !== null && parseChangeRequestUrl(url) !== null;
  },
  checkoutChangeRequestHost: () => null,
  changeRequestHeadRef: (number) => `refs/pull-requests/${number}/from`,
  recognizeRemote: ({ remoteUrl, host, hostname }) => {
    if (!namesBitbucket(hostname)) return null;
    const url = httpUrl(remoteUrl);
    const path = url?.pathname ?? "/";
    const repository = parseWebPath(path) ?? parseHttpClonePath(path);
    // Without `/scm/`, an HTTP clone URL is a proxy for Bitbucket Cloud, which keeps that kind.
    return path !== "/" && repository === null
      ? null
      : {
          kind: KIND,
          name: "Bitbucket Data Center",
          baseUrl: url ? `${url.origin}${repository?.mount ?? ""}` : `https://${host}`,
        };
  },
  canonicalRepositoryKey,
  changeRequestHost,
  repositorySelector: ({ displayName, owner, name }) => {
    const path = displayName || (owner && name ? `${owner}/${name}` : "");
    const repository = parseRepositoryPath(path);
    return repository === null ? path || null : repositoryName(repository);
  },
  // Fork F06: membership and host-read admission require the exact origin locator.
  isChangeRequestInRepository: originAdmitsBitbucketDataCenterChangeRequest,
  canReadChangeRequestOnHost: originAdmitsBitbucketDataCenterChangeRequest,
  settings,
});
