import { describe, expect, it } from "@effect/vitest";
import { DEFAULT_SERVER_SETTINGS } from "@t3tools/contracts/settings";
import { SourceControlProviderKind } from "@t3tools/contracts/sourceControl";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { applyServerSettingsPatch } from "@t3tools/shared/serverSettings";
import * as TestSourceControlHost from "@t3tools/source-control-testing/TestSourceControlHost";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

import * as GitHubAgentEnvironment from "./gitHubAgentEnvironment.ts";
import * as GitHubCredentials from "./GitHubCredentials.ts";

const forCheckout = (input: {
  readonly remote: string;
  readonly projected?: string;
  readonly remotes?: string;
  readonly resolved?: string;
  readonly environment?: NodeJS.ProcessEnv;
  readonly onLookup?: () => void;
  readonly hosts: Record<
    string,
    {
      readonly account?: string;
      readonly owners?: Record<string, string>;
      readonly repositories?: Record<string, string>;
    }
  >;
  readonly credential: Omit<GitHubCredentials.GitHubCredential, "host" | "fingerprint">;
}) =>
  Effect.gen(function* () {
    const make = yield* GitHubAgentEnvironment.make;
    const environment = yield* make("/repo", {
      provider: {
        kind: SourceControlProviderKind.make("github"),
        name: "GitHub",
        baseUrl: "https://github.com",
      },
      remoteName: "origin",
      remoteUrl: input.projected ?? input.remote,
    });
    return Object.fromEntries(
      Object.entries(environment).map(([name, value]) => [
        name,
        { token: Redacted.value(value), account: value.label },
      ]),
    );
  }).pipe(
    Effect.provide(
      Layer.mergeAll(
        TestSourceControlHost.layer({
          settings: applyServerSettingsPatch(DEFAULT_SERVER_SETTINGS, {
            sourceControlHosts: {
              github: {
                hosts: Object.fromEntries(
                  Object.entries(input.hosts).map(([host, choice]) => [
                    host,
                    { enabled: true, ...choice },
                  ]),
                ),
              },
            },
          }),
          process: {
            run: (run) =>
              Effect.succeed({
                exitCode: ChildProcessSpawner.ExitCode(0),
                stdout:
                  run.args[0] === "remote"
                    ? (input.remotes ?? "origin\t" + input.remote + " (fetch)\n")
                    : (input.resolved ?? ""),
                stderr: "",
                stdoutTruncated: false,
                stderrTruncated: false,
              }),
          },
        }),
        Layer.succeed(
          GitHubCredentials.GitHubCredentials,
          GitHubCredentials.GitHubCredentials.of({
            get: (host) =>
              Effect.sync(() => {
                input.onLookup?.();
                return { host, fingerprint: "fp", ...input.credential };
              }),
            saved: () => Effect.succeedNone,
            fingerprint: () => Effect.succeed("fp"),
            invalidate: () => Effect.void,
          }),
        ),
      ),
    ),
    Effect.provideService(HostProcess.Environment, input.environment ?? {}),
  );

describe("GitHubAgentEnvironment", () => {
  it.effect("hands an agent the login Settings chose for the checkout's repository", () =>
    Effect.gen(function* () {
      const work = { token: Redacted.make("work-token"), source: "gh" as const, account: "work" };
      const owners = { "github.com": { owners: { acme: "work" } } };
      expect(
        yield* forCheckout({
          remote: "https://github.com/acme/web.git",
          hosts: owners,
          credential: work,
        }),
      ).toEqual({ GH_TOKEN: { token: "work-token", account: "github.com/work" } });
      const remote = "https://github.com/acme/web.git";
      const defaults = { remote, hosts: owners, credential: work };
      let lookups = 0;
      for (const mismatch of [
        { environment: { GH_REPO: "acme/other" } },
        { environment: { GH_REPO: "invalid" } },
        { environment: { GH_HOST: "github.example.test" } },
        { projected: "https://github.com/acme/other.git" },
        { projected: "https://github.com:8443/acme/web.git" },
        { remotes: "upstream\thttps://github.com/acme/web.git (fetch)\n" },
        {
          remotes:
            "origin\thttps://github.com/acme/web.git (fetch)\nupstream\thttps://github.com/acme/other.git (fetch)\n",
        },
        { resolved: "remote.origin.gh-resolved acme/other" },
        { remote: "github.com/acme/web" },
        {
          remotes:
            "origin\thttps://github.com/acme/web.git (fetch)\nupstream\thttps://github.com:8443/acme/web.git (fetch)\n",
        },
      ]) {
        expect(
          yield* forCheckout({
            ...defaults,
            ...mismatch,
            onLookup: () => {
              lookups += 1;
            },
          }),
        ).toEqual({});
      }
      expect(lookups).toBe(0);
      expect(yield* forCheckout({ ...defaults, environment: { GH_REPO: "acme/web" } })).toEqual({
        GH_TOKEN: { token: "work-token", account: "github.com/work" },
      });
      expect(
        yield* forCheckout({
          ...defaults,
          hosts: { "github.com": { account: "work", repositories: { "acme/web": "other" } } },
        }),
      ).toEqual({});
      // Nothing chosen leaves the agent's own gh login alone.
      expect(
        yield* forCheckout({
          remote: "https://github.com/acme/web.git",
          hosts: {},
          credential: work,
        }),
      ).toEqual({});
      // A chosen login gh no longer holds fell back to the active one, which gh uses anyway.
      expect(
        yield* forCheckout({
          remote: "https://github.com/acme/web.git",
          hosts: owners,
          credential: { ...work, account: "personal" },
        }),
      ).toEqual({});
      // A saved token outranks the choice for T3 Code and is never handed to an agent.
      expect(
        yield* forCheckout({
          remote: "https://github.com/acme/web.git",
          hosts: owners,
          credential: { token: Redacted.make("saved"), source: "settings" },
        }),
      ).toEqual({});
      // gh would send GH_TOKEN to any github.com-like host; an Enterprise Server keeps its own.
      expect(
        yield* forCheckout({
          remote: "https://ghe.example.test/acme/web.git",
          hosts: { "ghe.example.test": { owners: { acme: "work" } } },
          credential: work,
        }),
      ).toEqual({});
    }),
  );
});
