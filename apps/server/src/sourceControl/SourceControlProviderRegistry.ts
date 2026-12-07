import { SourceControlProviderKind } from "@t3tools/contracts";
import * as Cache from "effect/Cache";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Exit from "effect/Exit";
import * as Hash from "effect/Hash";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import {
  SourceControlProviderError,
  type SourceControlProviderDiscoveryItem,
} from "@t3tools/contracts";

import * as BuiltInDrivers from "./builtInDrivers.ts";
import { sourceControlDefinitions } from "./sourceControlDefinitions.ts";
import * as SourceControlProvider from "@t3tools/source-control-core/server/SourceControlProvider";
import {
  probeSourceControlProvider,
  refineUnknownRemoteProvider,
  type SourceControlProviderDiscoverySpec,
  type UnknownRemoteVerdict,
} from "@t3tools/source-control-core/server/discovery";
import * as SourceControlHost from "@t3tools/source-control-core/server/SourceControlHost";

import * as OriginRepositoryMutationAuthority from "../fork/OriginRepositoryMutationAuthority.ts";
import {
  bindOriginProviderContext,
  originContainsHostedLink,
  originProviderRefinementContext,
  pickOriginSourceControlContext,
  requireOriginCreationRepository,
  requireSupportedOriginContext,
} from "../fork/sourceControlContextPolicy.ts";
import * as ServerConfig from "../config.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as VcsDriverRegistry from "../vcs/VcsDriverRegistry.ts";

const PROVIDER_DETECTION_CACHE_CAPACITY = 2_048;
const PROVIDER_DETECTION_CACHE_TTL = Duration.seconds(5);
const UNKNOWN_REMOTE_CACHE_CAPACITY = 512;
const UNKNOWN_REMOTE_CACHE_TTL = Duration.hours(1);

export interface SourceControlProviderRegistration {
  readonly kind: SourceControlProviderKind;
  readonly provider: SourceControlProvider.SourceControlProvider["Service"];
  readonly discovery: SourceControlProviderDiscoverySpec;
}

export interface SourceControlProviderHandle {
  readonly provider: SourceControlProvider.SourceControlProvider["Service"];
  readonly context: SourceControlProvider.SourceControlProviderContext | null;
}

export class SourceControlProviderRegistry extends Context.Service<
  SourceControlProviderRegistry,
  {
    readonly resolveLink: (
      input: Parameters<SourceControlProvider.ResolveSourceControlLink>[0],
    ) => Effect.Effect<ReturnType<SourceControlProvider.ResolveSourceControlLink>>;
    readonly get: (
      kind: SourceControlProviderKind,
    ) => Effect.Effect<
      SourceControlProvider.SourceControlProvider["Service"],
      SourceControlProviderError
    >;
    readonly resolveHandle: (input: {
      readonly cwd: string;
      readonly context?: SourceControlProvider.SourceControlProviderContext;
    }) => Effect.Effect<SourceControlProviderHandle, SourceControlProviderError>;
    /** Fork F06: origin-bound, live-revalidated handle for change request creation. */
    readonly resolveChangeRequestHandle: (input: {
      readonly cwd: string;
    }) => Effect.Effect<SourceControlProviderHandle, SourceControlProviderError>;
    readonly resolve: (input: {
      readonly cwd: string;
    }) => Effect.Effect<
      SourceControlProvider.SourceControlProvider["Service"],
      SourceControlProviderError
    >;
    readonly discover: Effect.Effect<ReadonlyArray<SourceControlProviderDiscoveryItem>>;
  }
>()("t3/sourceControl/SourceControlProviderRegistry") {}

function unsupportedProvider(
  kind: SourceControlProviderKind,
): SourceControlProvider.SourceControlProvider["Service"] {
  // Binding context does not create a second provider-operation span.
  return SourceControlProvider.SourceControlProvider.of({
    kind,
    // Unknown hosts, and hosts whose forge a feature flag leaves out, have no readable change
    // requests; return none to avoid poll warnings on every refresh.
    listChangeRequests: Effect.fn("SourceControlProviderRegistry.unsupported.listChangeRequests")(
      () => Effect.succeed([]),
    ),
    getChangeRequest: (input) =>
      new SourceControlProviderError({
        provider: kind,
        operation: "getChangeRequest",
        cwd: input.cwd,
        reference: SourceControlProvider.transportSafeSourceControlErrorValue(input.reference),
        detail: `No ${kind} source control provider is registered.`,
      }),
    createChangeRequest: (input) =>
      new SourceControlProviderError({
        provider: kind,
        operation: "createChangeRequest",
        cwd: input.cwd,
        reference: SourceControlProvider.transportSafeSourceControlErrorValue(input.headSelector),
        detail: `No ${kind} source control provider is registered.`,
      }),
    getRepositoryCloneUrls: (input) =>
      new SourceControlProviderError({
        provider: kind,
        operation: "getRepositoryCloneUrls",
        cwd: input.cwd,
        repository: SourceControlProvider.transportSafeSourceControlErrorValue(input.repository),
        detail: `No ${kind} source control provider is registered.`,
      }),
    createRepository: (input) =>
      new SourceControlProviderError({
        provider: kind,
        operation: "createRepository",
        cwd: input.cwd,
        repository: SourceControlProvider.transportSafeSourceControlErrorValue(input.repository),
        detail: `No ${kind} source control provider is registered.`,
      }),
    getDefaultBranch: (input) =>
      new SourceControlProviderError({
        provider: kind,
        operation: "getDefaultBranch",
        cwd: input.cwd,
        detail: `No ${kind} source control provider is registered.`,
      }),
    checkoutChangeRequest: (input) =>
      new SourceControlProviderError({
        provider: kind,
        operation: "checkoutChangeRequest",
        cwd: input.cwd,
        reference: SourceControlProvider.transportSafeSourceControlErrorValue(input.reference),
        detail: `No ${kind} source control provider is registered.`,
      }),
  });
}

function selectProviderContext(
  remotes: ReadonlyArray<{
    readonly name: string;
    readonly url: string;
  }>,
): SourceControlProvider.SourceControlProviderContext | null {
  // Fork F06: provider context comes from the literal origin remote only.
  return pickOriginSourceControlContext(remotes);
}

// A host asks to place a remote it claimed (Forgejo's login lookup), so only it is consulted.
function claimingKind(remoteUrl: string): SourceControlProviderKind | undefined {
  const kind = sourceControlDefinitions.recognizeRemote(remoteUrl)?.kind;
  return kind === "unknown" ? undefined : kind;
}

// Failed probes are not cached, so cwd is irrelevant; equality ignores lookup, unlike Data.Class.
class UnknownRemoteLookup {
  readonly key: string;
  readonly lookup: Effect.Effect<UnknownRemoteVerdict>;

  constructor(
    context: SourceControlProvider.SourceControlProviderContext,
    lookup: Effect.Effect<UnknownRemoteVerdict>,
  ) {
    this.lookup = lookup;
    this.key = [
      context.provider.name,
      context.provider.baseUrl,
      context.remoteUrl.trim().replace(/(?<!\/\/[^/]*)[^/:]+\/[^/:]+\/?$/u, ""),
      context.requestedHost ?? "",
    ].join("\n");
  }

  [Equal.symbol](that: unknown): boolean {
    return that instanceof UnknownRemoteLookup && that.key === this.key;
  }
  [Hash.symbol](): number {
    return Hash.string(this.key);
  }
}

function discoveryFingerprint(items: ReadonlyArray<SourceControlProviderDiscoveryItem>): string {
  return JSON.stringify(
    items.map((item) => [
      item.kind,
      item.status,
      item.auth.status,
      Option.getOrNull(item.auth.host),
      item.auth.accounts?.map((account) => [account.host, account.authenticated]) ?? null,
    ]),
  );
}

const makeRegistry = Effect.fn("makeSourceControlProviderRegistry")(function* (input: {
  readonly get: (
    kind: SourceControlProviderKind,
  ) => Effect.Effect<SourceControlProvider.SourceControlProvider["Service"] | null>;
  /** One host's spec when `kind` is given, else every host's. */
  readonly discoverySpecs: (
    kind?: SourceControlProviderKind,
  ) => Effect.Effect<ReadonlyArray<SourceControlProviderDiscoverySpec>>;
}) {
  const config = yield* ServerConfig.ServerConfig;
  const serverSettings = yield* ServerSettings.ServerSettingsService;
  const { process } = yield* SourceControlHost.SourceControlHost;
  const vcsRegistry = yield* VcsDriverRegistry.VcsDriverRegistry;
  const mutationAuthority = yield* OriginRepositoryMutationAuthority.make;
  const providerFor = (kind: SourceControlProviderKind) =>
    input.get(kind).pipe(Effect.map((provider) => provider ?? unsupportedProvider(kind)));
  const get: SourceControlProviderRegistry["Service"]["get"] = (kind) =>
    providerFor(kind).pipe(
      Effect.map((provider) => bindOriginProviderContext(provider, null, mutationAuthority)),
    );

  const unknownRemoteCache = yield* Cache.makeWith(
    (request: UnknownRemoteLookup) => request.lookup,
    {
      capacity: UNKNOWN_REMOTE_CACHE_CAPACITY,
      timeToLive: (exit) =>
        Exit.isSuccess(exit) && exit.value.settled ? UNKNOWN_REMOTE_CACHE_TTL : Duration.zero,
    },
  );
  const settingsChanges = yield* serverSettings.subscribeChanges;
  yield* Stream.runForEach(settingsChanges, () => Cache.invalidateAll(unknownRemoteCache)).pipe(
    Effect.forkScoped,
  );

  let lastDiscovery: string | undefined;

  const refineContext = (
    cwd: string,
    context: SourceControlProvider.SourceControlProviderContext | null,
  ): Effect.Effect<SourceControlProvider.SourceControlProviderContext | null> =>
    context === null || context.provider.kind !== "unknown"
      ? Effect.succeed(context)
      : Cache.get(
          unknownRemoteCache,
          new UnknownRemoteLookup(
            context,
            input
              .discoverySpecs(claimingKind(context.remoteUrl))
              .pipe(
                Effect.flatMap((specs) =>
                  refineUnknownRemoteProvider({ specs, process, cwd, context }),
                ),
              ),
          ),
        ).pipe(Effect.map(({ provider }) => (provider ? { ...context, provider } : context)));

  const detectProviderContext = Effect.fn("SourceControlProviderRegistry.detectProviderContext")(
    function* (cwd: string, requested?: SourceControlProvider.SourceControlProviderContext) {
      const handle = yield* vcsRegistry.resolve({ cwd }).pipe(
        Effect.mapError(
          (error) =>
            new SourceControlProviderError({
              provider: SourceControlProviderKind.make("unknown"),
              operation: "detectProvider",
              cwd,
              detail: "Failed to detect source control provider.",
              cause: error,
            }),
        ),
      );
      const remotes = yield* handle.driver.listRemotes(cwd).pipe(
        Effect.mapError(
          (error) =>
            new SourceControlProviderError({
              provider: SourceControlProviderKind.make("unknown"),
              operation: "detectProvider",
              cwd,
              detail: "Failed to detect source control provider.",
              cause: error,
            }),
        ),
      );
      // Fork F06: caller hints are rebound to the live origin before refinement.
      return yield* refineContext(
        cwd,
        originProviderRefinementContext(selectProviderContext(remotes.remotes), requested),
      );
    },
  );

  const providerContextCache = yield* Cache.makeWith<
    string,
    SourceControlProvider.SourceControlProviderContext | null,
    SourceControlProviderError
  >((cwd) => detectProviderContext(cwd), {
    capacity: PROVIDER_DETECTION_CACHE_CAPACITY,
    timeToLive: (exit) => (Exit.isSuccess(exit) ? PROVIDER_DETECTION_CACHE_TTL : Duration.zero),
  });

  const resolveHandle: SourceControlProviderRegistry["Service"]["resolveHandle"] = (input) =>
    (input.context === undefined
      ? Cache.get(providerContextCache, input.cwd)
      : detectProviderContext(input.cwd, input.context)
    ).pipe(
      Effect.flatMap((context) =>
        providerFor(context?.provider.kind ?? SourceControlProviderKind.make("unknown")).pipe(
          Effect.map(
            (provider) =>
              ({
                provider: bindOriginProviderContext(provider, context, mutationAuthority),
                context,
              }) satisfies SourceControlProviderHandle,
          ),
        ),
      ),
    );

  const inspectRemotesError = (cwd: string, cause: unknown) =>
    new SourceControlProviderError({
      provider: SourceControlProviderKind.make("unknown"),
      operation: "resolveChangeRequestHandle",
      cwd,
      detail: "Origin-only policy could not inspect the repository remotes.",
      cause,
    });

  const resolveChangeRequestHandle: SourceControlProviderRegistry["Service"]["resolveChangeRequestHandle"] =
    Effect.fn("SourceControlProviderRegistry.resolveChangeRequestHandle")(function* (input) {
      const handle = yield* vcsRegistry
        .resolve({ cwd: input.cwd })
        .pipe(Effect.mapError((cause) => inspectRemotesError(input.cwd, cause)));
      const remoteResult = yield* handle.driver
        .listRemotes(input.cwd)
        .pipe(Effect.mapError((cause) => inspectRemotesError(input.cwd, cause)));
      const { origin, expectedIdentity } = yield* requireOriginCreationRepository(
        input.cwd,
        remoteResult.remotes,
      );
      yield* mutationAuthority.authorize({ cwd: input.cwd, expectedIdentity }).pipe(
        Effect.mapError(
          (cause) =>
            new SourceControlProviderError({
              provider: SourceControlProviderKind.make("unknown"),
              operation: "resolveChangeRequestHandle",
              cwd: input.cwd,
              detail: cause.detail,
              cause,
            }),
        ),
      );
      const context = yield* requireSupportedOriginContext(
        input.cwd,
        yield* refineContext(
          input.cwd,
          selectProviderContext([{ name: origin.name, url: origin.url }]),
        ),
      );
      const provider = yield* providerFor(context.provider.kind);
      return {
        provider: bindOriginProviderContext(provider, context, mutationAuthority),
        context,
      } satisfies SourceControlProviderHandle;
    });

  return SourceControlProviderRegistry.of({
    resolveLink: Effect.fn("SourceControlProviderRegistry.resolveLink")((link) => {
      if (link.url.protocol !== "https:" || link.url.username || link.url.password) {
        return Effect.undefined;
      }
      const kind = sourceControlDefinitions.recognizeRemote(link.url.href)?.kind;
      if (!kind) return Effect.undefined;
      return input.get(kind).pipe(
        Effect.map((provider) => {
          const read = provider?.resolveLink?.(link);
          if (read === undefined) return undefined;
          // Fork F06: a linked subject is read only when it lives in the exact origin repository.
          return detectProviderContext(link.cwd).pipe(
            Effect.flatMap((context) =>
              context?.provider.kind === kind && originContainsHostedLink(context, link.url)
                ? read
                : Effect.fail(
                    new SourceControlProviderError({
                      provider: kind,
                      operation: "resolveLink",
                      cwd: link.cwd,
                      detail: "The linked subject is outside the exact origin repository.",
                    }),
                  ),
            ),
          );
        }),
      );
    }),
    get,
    resolveHandle,
    resolveChangeRequestHandle,
    resolve: Effect.fn("SourceControlProviderRegistry.resolve")(function (input) {
      return resolveHandle(input).pipe(Effect.map((handle) => handle.provider));
    }),
    discover: input.discoverySpecs().pipe(
      Effect.flatMap((discoverySpecs) =>
        Effect.forEach(
          discoverySpecs,
          (spec) =>
            probeSourceControlProvider({
              spec,
              process,
              cwd: config.cwd,
            }),
          { concurrency: "unbounded" },
        ),
      ),
      // A CLI installed or signed in since the last check may claim a remote no forge claimed.
      Effect.tap((items) => {
        const fingerprint = discoveryFingerprint(items);
        if (fingerprint === lastDiscovery) return Effect.void;
        const changed = lastDiscovery !== undefined;
        lastDiscovery = fingerprint;
        return changed ? Cache.invalidateAll(unknownRemoteCache) : Effect.void;
      }),
    ),
  });
});

/** @public */
export const makeWithProviders = Effect.fn("makeSourceControlProviderRegistryWithProviders")(
  function (registrations: ReadonlyArray<SourceControlProviderRegistration>) {
    const providers = new Map(
      registrations.map((registration) => [registration.kind, registration.provider]),
    );
    return makeRegistry({
      get: (kind) => Effect.succeed(providers.get(kind) ?? null),
      discoverySpecs: (kind) =>
        Effect.succeed(
          registrations.flatMap((registration) =>
            kind === undefined || registration.kind === kind ? [registration.discovery] : [],
          ),
        ),
    });
  },
);

const make = Effect.gen(function* () {
  const drivers = yield* BuiltInDrivers.SourceControlDrivers;
  return yield* makeRegistry({
    get: (kind) =>
      drivers.get(kind).pipe(Effect.map((instance) => instance?.sourceControl ?? null)),
    discoverySpecs: (kind) =>
      Effect.forEach(kind === undefined ? drivers.kinds : [kind], (kind) => drivers.get(kind)).pipe(
        Effect.map((instances) => instances.flatMap((instance) => instance?.discovery ?? [])),
      ),
  });
});

export const layer = Layer.effect(SourceControlProviderRegistry, make);
