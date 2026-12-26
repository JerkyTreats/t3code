import { type ChangeRequest, SourceControlProviderError } from "@t3tools/contracts/sourceControl";
import {
  providerAuth,
  type SourceControlApiDiscoverySpec,
} from "@t3tools/source-control-core/server/discovery";
import * as SourceControlHost from "@t3tools/source-control-core/server/SourceControlHost";
import * as SourceControlProvider from "@t3tools/source-control-core/server/SourceControlProvider";
import { selectOriginRemote } from "@t3tools/source-control-core/server/fork/originOnlySourceControlPolicy";
import {
  parseGitRemoteHost,
  unknownRemoteProvider,
} from "@t3tools/source-control-core/shared/definition";
import { sanitizeBranchFragment } from "@t3tools/shared/git";
import * as Cache from "effect/Cache";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as FileSystem from "effect/FileSystem";
import * as Schema from "effect/Schema";

import { definition } from "../shared/definition.ts";
import {
  canonicalRepositoryName,
  normalizeMountPath,
  parseRepositoryPath,
  type RepositoryAddress,
  repositoryName,
  repositoryWebPath,
} from "../shared/repositoryAddress.ts";
import * as BitbucketDataCenterApi from "./BitbucketDataCenterApi.ts";
import {
  Branch,
  cloneUrls,
  isCrossRepository,
  PullRequest,
  Repository,
  repositoryNameOf,
  toChangeRequest,
  User,
} from "./bitbucketDataCenterJson.ts";

const { BitbucketDataCenterError } = BitbucketDataCenterApi;
const isApiError = Schema.is(BitbucketDataCenterError);
type Service = SourceControlProvider.SourceControlProvider["Service"];

const INSTALL_HINT =
  "Add your Bitbucket server URL and an HTTP access token in Settings → Source control & issues.";
/** Draft pull requests arrived in 8.18; an older server ignores the field and opens a normal one. */
const DRAFTS_SINCE = [8, 18] as const;

function formatDiscoveryHost(baseUrl: string): string {
  const parsed = new URL(baseUrl);
  const mount = normalizeMountPath(parsed.pathname);
  return parsed.protocol === "http:" ? `${parsed.origin}${mount}` : `${parsed.host}${mount}`;
}

export const repositoryPath = (repository: RepositoryAddress) =>
  `/rest/api/latest/projects/${encodeURIComponent(repository.project)}/repos/${encodeURIComponent(repository.slug)}`;

/** Branch lookups repeat for every thread; a new fork shows up once this runs out. */
const FORKS_TTL = Duration.minutes(2);

const STATE = { open: "OPEN", closed: "DECLINED", merged: "MERGED", all: "ALL" } as const;

function toSourceControlChangeRequest(
  pullRequest: PullRequest,
  originRepository?: RepositoryAddress,
): ChangeRequest {
  const change = toChangeRequest(pullRequest, "");
  const originCanonical = originRepository ? canonicalRepositoryName(originRepository) : null;
  const fromCanonical = canonicalRepositoryName({
    mount: "",
    project: pullRequest.fromRef.repository.project.key.trim(),
    slug: pullRequest.fromRef.repository.slug.trim(),
  });
  const toCanonical = canonicalRepositoryName({
    mount: "",
    project: pullRequest.toRef.repository.project.key.trim(),
    slug: pullRequest.toRef.repository.slug.trim(),
  });
  const crossRepository =
    isCrossRepository(pullRequest) ||
    fromCanonical !== toCanonical ||
    (originCanonical !== null && fromCanonical !== originCanonical);
  return {
    provider: definition.kind,
    number: change.number,
    title: change.title,
    url: change.url,
    baseRefName: change.baseBranch,
    headRefName: change.headBranch,
    ...(change.headSha ? { headSha: change.headSha } : {}),
    state: change.state,
    ...(change.isDraft ? { isDraft: true } : {}),
    updatedAt: DateTime.make(pullRequest.updatedDate),
    isCrossRepository: crossRepository,
    headRepositoryNameWithOwner: change.headRepositoryNameWithOwner,
    headRepositoryOwnerLogin: pullRequest.fromRef.repository.project.key,
  };
}

export const make = Effect.gen(function* () {
  const api = yield* BitbucketDataCenterApi.BitbucketDataCenterApi;
  const { git } = yield* SourceControlHost.SourceControlHost;
  const fileSystem = yield* FileSystem.FileSystem;

  const fail = (operation: string, detail: string) =>
    new BitbucketDataCenterError({ operation, reason: "failed", detail });

  const mapError = (
    operation: string,
    cwd: string,
    named: { reference?: string; repository?: string } = {},
  ) =>
    Effect.mapError((cause: unknown) => {
      const safe = SourceControlProvider.transportSafeSourceControlErrorValue;
      return new SourceControlProviderError({
        provider: definition.kind,
        operation,
        cwd,
        ...(named.reference === undefined ? {} : { reference: safe(named.reference) }),
        ...(named.repository === undefined ? {} : { repository: safe(named.repository) }),
        detail: isApiError(cause) ? cause.detail : "Bitbucket Data Center operation failed.",
        cause,
      });
    });

  /** The repository a written name or the checkout's exact origin remote refers to, on the configured server. */
  const resolveRepository = Effect.fn("BitbucketDataCenterSourceControlProvider.resolveRepository")(
    function* (input: {
      readonly cwd: string;
      readonly context?: SourceControlProvider.SourceControlProviderContext;
      readonly repository?: string;
      readonly providerBaseUrl?: string;
    }) {
      if (input.repository !== undefined) {
        if (input.providerBaseUrl !== undefined) {
          const configured = yield* api.baseUrl;
          const requested = URL.parse(input.providerBaseUrl.trim());
          const configuredUrl = configured === null ? null : URL.parse(configured);
          if (
            configuredUrl === null ||
            requested === null ||
            requested.origin.toLowerCase() !== configuredUrl.origin.toLowerCase() ||
            requested.pathname.replace(/\/+$/u, "").toLowerCase() !==
              configuredUrl.pathname.replace(/\/+$/u, "").toLowerCase()
          ) {
            return yield* fail(
              "resolveRepository",
              "Origin-only policy requires the selected Bitbucket Data Center endpoint to match the configured server.",
            );
          }
        }
        const written = input.repository.trim();
        const repository = /^[a-z][a-z0-9+.-]*:\/\//iu.test(written)
          ? yield* api.repositoryOfRemote(written)
          : parseRepositoryPath(written);
        if (repository !== null) return repository;
        return yield* fail(
          "resolveRepository",
          "Name the repository as PROJECT/repository, or ~user/repository for a personal one.",
        );
      }
      // Fork F06: only the literal origin remote may authorize repository identity.
      let originUrl: string | undefined;
      if (input.context !== undefined) {
        if (input.context.remoteName !== "origin") {
          return yield* fail(
            "resolveRepository",
            "Origin-only policy requires an exact Bitbucket Data Center origin repository context.",
          );
        }
        originUrl = input.context.remoteUrl;
      } else {
        const listed = yield* git.remotes(input.cwd).pipe(
          Effect.flatten,
          Effect.mapError(() => fail("resolveRepository", "Git could not list the remotes.")),
        );
        originUrl = selectOriginRemote(listed.remotes)?.url;
      }
      if (originUrl === undefined) {
        return yield* fail(
          "resolveRepository",
          "Origin-only policy requires an exact Bitbucket Data Center origin remote.",
        );
      }
      const repository = yield* api.repositoryOfRemote(originUrl);
      if (repository !== null) return repository;
      return yield* fail(
        "resolveRepository",
        (yield* api.baseUrl) === null
          ? BitbucketDataCenterApi.NOT_CONFIGURED
          : "This repository's origin remote is not on the Bitbucket server named in Settings → Source control & issues.",
      );
    },
  );

  const getRepository = (repository: RepositoryAddress) =>
    api.json({ operation: "getRepository", path: repositoryPath(repository) }, Repository).pipe(
      Effect.mapError((error) =>
        error.reason === "not-found"
          ? new BitbucketDataCenterError({
              ...error,
              detail: SourceControlProvider.repositoryNotFoundDetail(repositoryName(repository)),
            })
          : error,
      ),
    );

  const getOriginPullRequest = Effect.fn(
    "BitbucketDataCenterSourceControlProvider.getOriginPullRequest",
  )(function* (input: Parameters<Service["getChangeRequest"]>[0]) {
    const reference = input.reference.trim();
    const url = URL.parse(reference);
    const linked = url && definition.parseChangeRequestUrl(url);
    const number = linked?.number ?? Number(/^#?(\d+)$/u.exec(reference)?.[1]);
    if (!Number.isSafeInteger(number) || number <= 0) {
      return yield* fail("getPullRequest", "Name a pull request by its number or URL.");
    }
    const originRepository = yield* resolveRepository(input);
    if (linked) {
      const linkedRepository = yield* api.repositoryOfRemote(linked.repositoryUrl);
      if (
        linkedRepository === null ||
        canonicalRepositoryName(linkedRepository) !== canonicalRepositoryName(originRepository)
      ) {
        return yield* fail(
          "getPullRequest",
          "Origin-only policy requires a pull request number or URL in the exact origin repository.",
        );
      }
    }
    const pullRequest = yield* api.json(
      {
        operation: "getPullRequest",
        path: `${repositoryPath(originRepository)}/pull-requests/${number}`,
      },
      PullRequest,
    );
    return { originRepository, pullRequest };
  });

  const forks = yield* Cache.makeWith(
    (path: string) =>
      api
        .pages({ operation: "listForks", path }, Repository)
        .pipe(
          Effect.map(({ items }) =>
            items.map(({ project, slug }) => ({ project: project.key, slug })),
          ),
        ),
    {
      capacity: 32,
      timeToLive: (exit) => (Exit.isSuccess(exit) ? FORKS_TTL : Duration.zero),
    },
  );

  /**
   * The repository a head selector means. A selector often names only the owner of a fork, whose
   * repository can have any name, so the target's forks say which one it is. Null for no fork.
   */
  const sourceRepository = Effect.fnUntraced(function* (
    target: RepositoryAddress,
    selector: SourceControlProvider.SourceControlRefSelector | undefined,
  ) {
    const written = selector?.repository;
    if (written?.includes("/")) return parseRepositoryPath(written);
    const owner = selector?.owner ?? target.project;
    if (written !== undefined) return { mount: "", project: owner, slug: written };
    if (owner.toLowerCase() === target.project.toLowerCase()) return target;
    const fork = (yield* Cache.get(forks, `${repositoryPath(target)}/forks`)).find(
      ({ project }) => project.toLowerCase() === owner.toLowerCase(),
    );
    return fork === undefined ? null : { mount: "", ...fork };
  });

  /** The web form adds these for the author; the REST API leaves that to its caller. */
  const defaultReviewers = Effect.fnUntraced(function* (
    target: RepositoryAddress,
    source: RepositoryAddress,
    sourceRefId: string,
    targetRefId: string,
  ) {
    const targetId = (yield* getRepository(target)).id;
    const sourceId =
      canonicalRepositoryName(source) === canonicalRepositoryName(target)
        ? targetId
        : (yield* getRepository(source)).id;
    const [reviewers, viewer] = yield* Effect.all(
      [
        api.json(
          {
            operation: "getDefaultReviewers",
            path: `${repositoryPath(target).replace("/rest/api/", "/rest/default-reviewers/")}/reviewers`,
            query: { sourceRepoId: sourceId, targetRepoId: targetId, sourceRefId, targetRefId },
          },
          Schema.Array(User),
        ),
        api.viewer,
      ],
      { concurrency: 2 },
    );
    return reviewers.flatMap(({ name }) => (name === viewer ? [] : [{ user: { name } }]));
  });

  const requireDrafts = api
    .json(
      { operation: "getServerVersion", path: "/rest/api/latest/application-properties" },
      Schema.Struct({ version: Schema.String }),
    )
    .pipe(
      Effect.flatMap(({ version }) => {
        const [major = 0, minor = 0] = version.split(".").map(Number);
        return major > DRAFTS_SINCE[0] || (major === DRAFTS_SINCE[0] && minor >= DRAFTS_SINCE[1])
          ? Effect.void
          : Effect.fail(
              fail("createPullRequest", `Bitbucket ${version} has no draft pull requests.`),
            );
      }),
    );

  const refineRepositoryIdentity: NonNullable<Service["refineRepositoryIdentity"]> = Effect.fn(
    "BitbucketDataCenterSourceControlProvider.refineRepositoryIdentity",
  )(function* ({ identity, resolveContext }) {
    const { remoteName, remoteUrl } = identity.locator;
    const remote = parseGitRemoteHost(remoteUrl);
    if (
      remote === null ||
      !identity.rootPath ||
      (identity.provider !== undefined &&
        identity.provider !== "unknown" &&
        identity.provider !== definition.kind)
    ) {
      return identity;
    }
    const context = yield* resolveContext({
      cwd: identity.rootPath,
      context: { provider: unknownRemoteProvider(remote), remoteName, remoteUrl },
    });
    if (context?.provider.kind !== definition.kind) return identity;
    // Always derive the canonical web baseUrl from the configured Bitbucket Data Center API
    // endpoint rather than a guessed host from direct remote-name recognition, preserving mount,
    // port, and separate web hostnames across verified SSH checkouts.
    const configuredBaseUrl = yield* api.baseUrl.pipe(Effect.orElseSucceed(() => null));
    if (configuredBaseUrl === null) return identity;
    const baseUrl = new URL(configuredBaseUrl);
    const mount = normalizeMountPath(baseUrl.pathname);
    const addressOf = (url: string) =>
      api.repositoryOfRemote(url).pipe(Effect.orElseSucceed(() => null));
    const repository = yield* addressOf(remoteUrl);
    if (repository === null) return identity;
    // HTTP and SSH remotes differ in host and path, so both are keyed by the web address.
    const keyOf = (address: RepositoryAddress) =>
      `${baseUrl.hostname.toLowerCase()}/${canonicalRepositoryName(address)}`;
    const originUrl = identity.origin?.remoteUrl;
    const originRepository = originUrl === undefined ? null : yield* addressOf(originUrl);
    const { origin, ...rest } = identity;
    const refinedOrigin =
      origin === undefined || originRepository === null
        ? origin
        : keyOf(originRepository) === keyOf(repository)
          ? undefined
          : {
              ...origin,
              canonicalKey: keyOf(originRepository),
              displayName: repositoryName(originRepository),
            };
    return {
      ...rest,
      canonicalKey: keyOf(repository),
      provider: definition.kind,
      displayName: repositoryName(repository),
      owner: repository.project,
      name: repository.slug,
      webUrl: `${baseUrl.origin}${repositoryWebPath({ ...repository, mount })}`,
      ...(refinedOrigin === undefined ? {} : { origin: refinedOrigin }),
    };
  });

  return SourceControlProvider.SourceControlProvider.of({
    kind: definition.kind,
    repositoryNameFromRemoteUrl: (url) => {
      const path = SourceControlProvider.repositoryPathFromRemoteUrl(url);
      const repository = path === null ? null : parseRepositoryPath(path);
      return repository === null ? path : repositoryName(repository);
    },
    refineRepositoryIdentity,
    // An SSH remote may name another host than the web server's.
    resolveRemoteWebHost: Effect.fn(
      "BitbucketDataCenterSourceControlProvider.resolveRemoteWebHost",
    )(
      function* ({ context }) {
        const provider = yield* api.recognizeRemote(context.remoteUrl);
        return provider === null ? null : new URL(provider.baseUrl).host.toLowerCase();
      },
      (effect, input) => effect.pipe(mapError("resolveRemoteWebHost", input.cwd)),
    ),
    listChangeRequests: Effect.fn("BitbucketDataCenterSourceControlProvider.listChangeRequests")(
      function* (input) {
        const target = yield* resolveRepository(input);
        const selector = SourceControlProvider.sourceControlRefFromInput(input);
        const source = yield* sourceRepository(target, selector);
        if (source === null) return [];
        // Only the repository that holds the branch can be asked for its pull requests.
        const { items } = yield* api.page(
          {
            operation: "listPullRequests",
            path: `${repositoryPath(source)}/pull-requests`,
            query: {
              state: STATE[input.state],
              direction: "OUTGOING",
              at: `refs/heads/${SourceControlProvider.sourceBranch(input)}`,
              limit: 100,
            },
          },
          PullRequest,
        );
        const targetName = canonicalRepositoryName(target);
        return items
          .filter(({ toRef }) => repositoryNameOf(toRef.repository).toLowerCase() === targetName)
          .slice(0, input.limit ?? 20)
          .map((item) => toSourceControlChangeRequest(item, target));
      },
      (effect, input) =>
        effect.pipe(mapError("listChangeRequests", input.cwd, { reference: input.headSelector })),
    ),
    getChangeRequest: Effect.fn("BitbucketDataCenterSourceControlProvider.getChangeRequest")(
      function (input) {
        return getOriginPullRequest(input).pipe(
          Effect.map(({ originRepository, pullRequest }) =>
            toSourceControlChangeRequest(pullRequest, originRepository),
          ),
          mapError("getChangeRequest", input.cwd, { reference: input.reference }),
        );
      },
    ),
    createsDraftChangeRequests: true,
    createChangeRequest: Effect.fn("BitbucketDataCenterSourceControlProvider.createChangeRequest")(
      function* (input) {
        const target = yield* resolveRepository(input);
        if (input.target?.repository) {
          const requested = yield* resolveRepository({
            cwd: input.cwd,
            repository: input.target.repository,
          });
          if (canonicalRepositoryName(requested) !== canonicalRepositoryName(target)) {
            return yield* fail(
              "createPullRequest",
              "Origin-only policy requires the target repository to match origin.",
            );
          }
        }
        const selector = SourceControlProvider.sourceControlRefFromInput(input);
        const source = yield* sourceRepository(target, selector);
        if (source === null) {
          return yield* fail(
            "createPullRequest",
            `${selector?.owner} has no fork of ${repositoryName(target)} that your account can see.`,
          );
        }
        const reference = (repository: RepositoryAddress, branch: string) => ({
          id: `refs/heads/${branch}`,
          repository: { slug: repository.slug, project: { key: repository.project } },
        });
        const fromRef = reference(source, SourceControlProvider.sourceBranch(input));
        const toRef = reference(target, input.target?.refName ?? input.baseRefName);
        const description = yield* fileSystem
          .readFileString(input.bodyFile)
          .pipe(
            Effect.mapError(() => fail("createPullRequest", "The description could not be read.")),
          );
        if (input.draft === true) yield* requireDrafts;
        const reviewers = yield* defaultReviewers(target, source, fromRef.id, toRef.id).pipe(
          // Reviewers can be added later, so failing to find them must not lose the pull request.
          Effect.orElseSucceed(() => []),
        );
        return yield* api
          .json(
            {
              operation: "createPullRequest",
              method: "POST",
              path: `${repositoryPath(target)}/pull-requests`,
              body: {
                title: input.title,
                description,
                fromRef,
                toRef,
                reviewers,
                ...(input.draft === true ? { draft: true } : {}),
              },
            },
            PullRequest,
          )
          .pipe(Effect.map((created) => toSourceControlChangeRequest(created, target)));
      },
      (effect, input) =>
        effect.pipe(mapError("createChangeRequest", input.cwd, { reference: input.headSelector })),
    ),
    getRepositoryCloneUrls: Effect.fn(
      "BitbucketDataCenterSourceControlProvider.getRepositoryCloneUrls",
    )(
      function* (input) {
        if (input.providerBaseUrl) {
          const configuredBaseUrl = yield* api.baseUrl.pipe(Effect.orElseSucceed(() => null));
          if (configuredBaseUrl === null) {
            return yield* fail("getRepositoryCloneUrls", INSTALL_HINT);
          }
          const requestedUrl = URL.parse(input.providerBaseUrl.trim());
          const configuredUrl = new URL(configuredBaseUrl);
          if (
            requestedUrl === null ||
            requestedUrl.host.toLowerCase() !== configuredUrl.host.toLowerCase() ||
            normalizeMountPath(requestedUrl.pathname) !== normalizeMountPath(configuredUrl.pathname)
          ) {
            return yield* fail(
              "getRepositoryCloneUrls",
              "Origin-only policy requires the repository lookup endpoint to match the configured Bitbucket Data Center server.",
            );
          }
        }
        return cloneUrls(yield* getRepository(yield* resolveRepository(input)));
      },
      (effect, input) =>
        effect.pipe(
          mapError("getRepositoryCloneUrls", input.cwd, { repository: input.repository }),
        ),
    ),
    createRepository: Effect.fn("BitbucketDataCenterSourceControlProvider.createRepository")(
      function* (input) {
        // Fork F06: validate requested providerBaseUrl against the configured Bitbucket Data Center
        // endpoint BEFORE creating any remote repository so mismatched mounts/ports never leave a
        // partially created remote repo.
        const configuredBaseUrl = yield* api.baseUrl.pipe(Effect.orElseSucceed(() => null));
        if (configuredBaseUrl === null) {
          return yield* fail("createRepository", INSTALL_HINT);
        }
        if (input.providerBaseUrl) {
          const requestedUrl = URL.parse(input.providerBaseUrl.trim());
          const configuredUrl = new URL(configuredBaseUrl);
          if (
            requestedUrl === null ||
            requestedUrl.host.toLowerCase() !== configuredUrl.host.toLowerCase() ||
            normalizeMountPath(requestedUrl.pathname) !== normalizeMountPath(configuredUrl.pathname)
          ) {
            return yield* fail(
              "createRepository",
              "Origin-only policy requires the publication endpoint to match the configured Bitbucket Data Center server.",
            );
          }
        }
        const { project, slug } = yield* resolveRepository(input);
        const created = yield* api.json(
          {
            operation: "createRepository",
            method: "POST",
            path: `/rest/api/latest/projects/${encodeURIComponent(project)}/repos`,
            body: { name: slug, scmId: "git", public: input.visibility === "public" },
          },
          Repository,
        );
        return cloneUrls(created);
      },
      (effect, input) =>
        effect.pipe(mapError("createRepository", input.cwd, { repository: input.repository })),
    ),
    publishHost: Effect.fn("BitbucketDataCenterSourceControlProvider.publishHost")(() =>
      api.baseUrl.pipe(
        Effect.map((baseUrl) => (baseUrl === null ? null : formatDiscoveryHost(baseUrl))),
        Effect.orElseSucceed(() => null),
      ),
    ),
    verifiedSshAuthority: Effect.fn(
      "BitbucketDataCenterSourceControlProvider.verifiedSshAuthority",
    )(() =>
      api.sshEndpoint.pipe(
        Effect.map((endpoint) =>
          endpoint === null ? null : `${endpoint.hostname.toLowerCase()}:${endpoint.port ?? "22"}`,
        ),
      ),
    ),
    getDefaultBranch: Effect.fn("BitbucketDataCenterSourceControlProvider.getDefaultBranch")(
      function* (input) {
        const repository = yield* resolveRepository(input);
        return yield* api
          .json(
            { operation: "getDefaultBranch", path: `${repositoryPath(repository)}/default-branch` },
            Branch,
          )
          .pipe(
            Effect.map(({ displayId }) => displayId),
            Effect.catchIf(
              ({ exceptionName }) => exceptionName?.endsWith(".NoDefaultBranchException") === true,
              () => Effect.succeed(null),
            ),
          );
      },
      (effect, input) => effect.pipe(mapError("getDefaultBranch", input.cwd)),
    ),
    checkoutChangeRequest: Effect.fn(
      "BitbucketDataCenterSourceControlProvider.checkoutChangeRequest",
    )(
      function* (input) {
        const { originRepository, pullRequest } = yield* getOriginPullRequest(input);
        const head = pullRequest.fromRef;
        const base = pullRequest.toRef;
        const originCanonical = canonicalRepositoryName(originRepository);
        const baseCanonical = canonicalRepositoryName({
          mount: "",
          project: base.repository.project.key.trim(),
          slug: base.repository.slug.trim(),
        });
        const headCanonical = canonicalRepositoryName({
          mount: "",
          project: head.repository.project.key.trim(),
          slug: head.repository.slug.trim(),
        });
        if (
          !Number.isSafeInteger(pullRequest.id) ||
          pullRequest.id <= 0 ||
          baseCanonical !== originCanonical ||
          head.displayId.trim().length === 0
        ) {
          return yield* fail(
            "checkoutChangeRequest",
            "Origin-only policy could not verify the pull request checkout target against origin.",
          );
        }
        const crossRepository = isCrossRepository(pullRequest) || headCanonical !== originCanonical;
        const localBranch = crossRepository
          ? `t3code/pr-${pullRequest.id}/${sanitizeBranchFragment(head.displayId)}`
          : head.displayId;
        const exists = (yield* git.listLocalBranchNames(input.cwd)).includes(localBranch);
        // Fork F06: cross-repository PR checkouts fetch Bitbucket's PR head ref through literal
        // `origin` into a private ref (avoiding shared FETCH_HEAD races) and never create, fetch,
        // or track a foreign remote.
        if (crossRepository) {
          const prRef = definition.changeRequestHeadRef?.(pullRequest.id);
          if (!prRef) {
            return yield* fail(
              "checkoutChangeRequest",
              "Origin-only policy could not establish a Bitbucket Data Center pull request ref on origin.",
            );
          }
          const fetchedRef = `refs/t3/fetch-ref/${SecureRandom.uuidV4Unsafe()}`;
          const dropFetchedRef = git
            .execute({
              operation: "BitbucketDataCenterSourceControlProvider.checkoutChangeRequest.dropRef",
              cwd: input.cwd,
              args: ["update-ref", "-d", fetchedRef],
            })
            .pipe(Effect.ignore({ log: true }));
          yield* Effect.gen(function* () {
            yield* git.execute({
              operation: "BitbucketDataCenterSourceControlProvider.checkoutChangeRequest.fetch",
              cwd: input.cwd,
              args: [
                "fetch",
                "--quiet",
                "--no-tags",
                "--no-write-fetch-head",
                "--",
                "origin",
                `+${prRef}:${fetchedRef}`,
              ],
            });
            if (!exists) {
              yield* git.createBranch({
                cwd: input.cwd,
                branch: localBranch,
                startPoint: fetchedRef,
              });
            } else if (input.force === true) {
              yield* git.execute({
                operation:
                  "BitbucketDataCenterSourceControlProvider.checkoutChangeRequest.resetBranch",
                cwd: input.cwd,
                args: ["checkout", "-B", localBranch, fetchedRef],
              });
              return;
            }
            yield* git.switchRef({ cwd: input.cwd, refName: localBranch });
          }).pipe(Effect.ensuring(dropFetchedRef));
          return;
        }
        const remote = { cwd: input.cwd, remoteName: "origin", remoteBranch: head.displayId };
        yield* input.force === true || !exists
          ? git.fetchRemoteBranch({ ...remote, localBranch })
          : git.fetchRemoteTrackingBranch(remote);
        yield* git.setBranchUpstream({ ...remote, branch: localBranch });
        yield* git.switchRef({ cwd: input.cwd, refName: localBranch });
      },
      (effect, input) =>
        effect.pipe(mapError("checkoutChangeRequest", input.cwd, { reference: input.reference })),
    ),
  });
});

export const makeDiscovery = Effect.gen(function* () {
  const api = yield* BitbucketDataCenterApi.BitbucketDataCenterApi;
  return {
    type: "api",
    kind: definition.kind,
    label: definition.label,
    installHint: INSTALL_HINT,
    probeAuth: Effect.all([api.baseUrl, api.viewer]).pipe(
      Effect.map(([baseUrl, viewer]) =>
        providerAuth({
          status: "authenticated",
          account: viewer,
          host: baseUrl === null ? undefined : formatDiscoveryHost(baseUrl),
        }),
      ),
      Effect.catch((error) =>
        api.baseUrl.pipe(
          Effect.orElseSucceed(() => null),
          Effect.map((baseUrl) =>
            providerAuth({
              status: error.reason === "unauthenticated" ? "unauthenticated" : "unknown",
              host: baseUrl === null ? undefined : formatDiscoveryHost(baseUrl),
              detail: error.detail,
            }),
          ),
        ),
      ),
    ),
    refineUnknownRemote: ({ context }) => api.recognizeRemote(context.remoteUrl),
  } satisfies SourceControlApiDiscoverySpec;
});
