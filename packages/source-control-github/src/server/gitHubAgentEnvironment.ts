import { gitHubAgentRepository } from "@t3tools/source-control-core/server/fork/originHostedProviderPolicy";
import type { SourceControlProviderContext } from "@t3tools/source-control-core/server/SourceControlProvider";
import { normalizeGitRemoteMutationTarget } from "@t3tools/shared/git";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as SourceControlHost from "@t3tools/source-control-core/server/SourceControlHost";
import {
  type HostAccountChoice,
  hostAccountsFor,
  readSourceControlHostSettings,
} from "@t3tools/source-control-core/shared/definition";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";

import * as GitHubClient from "../shared/definition.ts";
import * as GitHubCredentials from "./GitHubCredentials.ts";
import {
  parseGitHubRepositorySelector,
  parseFetchRemotes,
  selectGitHubBaseRepository,
} from "./gitHubRepositoryResolution.ts";

const NONE: Readonly<Record<string, Redacted.Redacted<string>>> = {};

const choosesLogin = ({ account, owners = {}, repositories = {} }: HostAccountChoice) =>
  account !== undefined || Object.keys(owners).length > 0 || Object.keys(repositories).length > 0;

/**
 * `GH_TOKEN` for an agent in a checkout whose repository Settings read as a chosen `gh` login,
 * so the agent's own `gh` acts as that account too. Only on github.com and GHE.com: gh sends
 * `GH_TOKEN` to whatever such host a command names, while an Enterprise Server keeps gh's own
 * per-host login. A saved or environment token outranks the choice and is never handed over.
 */
export const make = Effect.gen(function* () {
  const sourceControlHost = yield* SourceControlHost.SourceControlHost;
  const credentials = yield* GitHubCredentials.GitHubCredentials;
  const environment = yield* HostProcess.Environment;

  const gitRead = (cwd: string, args: ReadonlyArray<string>) =>
    sourceControlHost.process
      .run({
        operation: "GitHubAgentEnvironment.resolveRepository",
        command: "git",
        args,
        cwd,
        allowNonZeroExit: true,
        timeoutMs: 5_000,
      })
      .pipe(
        Effect.map((result) =>
          !result.stdoutTruncated &&
          (result.exitCode === 0 || (args[0] === "config" && result.exitCode === 1))
            ? result.stdout
            : null,
        ),
        Effect.orElseSucceed(() => null),
      );

  return Effect.fn("GitHubAgentEnvironment.forCheckout")(function* (
    cwd: string,
    origin: SourceControlProviderContext,
  ) {
    const settings = yield* sourceControlHost.settings.get.pipe(Effect.option);
    if (Option.isNone(settings)) return NONE;
    const { hosts } = readSourceControlHostSettings(
      GitHubClient.settings,
      settings.value.sourceControlHosts[GitHubClient.definition.kind],
    );
    // Runs on every turn start: don't spawn git unless a chosen login could apply.
    const mayApply = Object.entries(hosts).some(
      ([host, choice]) =>
        GitHubCredentials.isGitHubDotCom(host) && choice.enabled && choosesLogin(choice),
    );
    if (!mayApply) return NONE;
    const [remotes, resolved] = yield* Effect.all(
      [
        gitRead(cwd, ["remote", "-v"]),
        gitRead(cwd, ["config", "--get-regexp", "^remote\\..*\\.gh-resolved$"]),
      ],
      { concurrency: 2 },
    );
    if (remotes === null || resolved === null) return NONE;
    const locator = gitHubAgentRepository(origin, parseFetchRemotes(remotes));
    if (!locator || !GitHubCredentials.isGitHubDotCom(locator.host)) return NONE;
    const host = environment.GH_HOST?.trim().toLowerCase();
    if (host && host !== locator.host) return NONE;
    const override = environment.GH_REPO?.trim();
    const selected = override
      ? parseGitHubRepositorySelector(override, host || "github.com")
      : selectGitHubBaseRepository({
          remotes,
          resolved,
          host: locator.host,
          normalizeRemote: normalizeGitRemoteMutationTarget,
        });
    if (
      !selected ||
      ("host" in selected && selected.host !== locator.host) ||
      selected.owner.toLowerCase() !== locator.owner ||
      selected.name.toLowerCase() !== locator.name
    )
      return NONE;
    const repository = `${locator.owner}/${locator.name}`;
    const choice = hosts[locator.host];
    const [chosen] = hostAccountsFor(choice, repository);
    if (!choice?.enabled || !chosen) return NONE;
    const credential = yield* credentials.get(locator.host, repository).pipe(Effect.option);
    return Option.isSome(credential) &&
      credential.value.source === "gh" &&
      credential.value.host === locator.host &&
      credential.value.account === chosen
      ? {
          GH_TOKEN: Redacted.make(Redacted.value(credential.value.token), {
            label: `${locator.host}/${credential.value.account}`,
          }),
        }
      : NONE;
  });
});
