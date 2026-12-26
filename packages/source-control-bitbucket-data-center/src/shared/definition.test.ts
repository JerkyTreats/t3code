import * as Bitbucket from "@t3tools/source-control-bitbucket/shared/definition";
import { makeSourceControlDefinitionRegistry } from "@t3tools/source-control-core/shared/definition";
import { describe, expect, it } from "vite-plus/test";

import { definition } from "./definition.ts";

const registry = makeSourceControlDefinitionRegistry([Bitbucket.definition, definition], {
  recognizeRemotesIn: [definition.kind, Bitbucket.definition.kind],
});

describe("Bitbucket Data Center addresses", () => {
  it.each([
    [
      "https://git.acme.test/projects/WEB/repos/shop/pull-requests/7/overview",
      "git.acme.test",
      "web/shop",
    ],
    [
      "https://git.acme.test:8443/users/mo/repos/shop/pull-requests/7",
      "git.acme.test:8443",
      "~mo/shop",
    ],
    [
      "https://acme.test/bitbucket/projects/WEB/repos/shop/pull-requests/7/diff",
      "acme.test",
      "web/shop",
    ],
  ])("reads the pull request at %s on any host", (url, authority, repository) => {
    const parsed = registry.parseChangeRequestUrl(url);
    expect(parsed?.definition.kind).toBe("bitbucket-data-center");
    expect(parsed?.link).toMatchObject({ authority, repository, number: 7 });
    expect(
      definition.changeRequestUrl({ ...parsed!.link, webUrl: parsed!.link.repositoryUrl }),
    ).toBe(url.replace(/\/(?:overview|diff)$/u, ""));
  });

  it.each([
    ["https://bitbucket.acme.test/scm/web/shop.git", "bitbucket-data-center"],
    ["ssh://git@bitbucket.acme.test:7999/web/shop.git", "bitbucket-data-center"],
    // Hosts and shapes that were Bitbucket Cloud's before Data Center had a kind of its own.
    ["git@bitbucket.org:web/shop.git", "bitbucket"],
    ["https://bitbucket.acme.test/web/shop.git", "bitbucket"],
    ["https://git.acme.test/scm/web/shop.git", "unknown"],
  ])("recognizes %s as %s", (remote, kind) => {
    expect(registry.recognizeRemote(remote)?.kind).toBe(kind);
  });

  it("matches a pull request to a checkout over HTTP, SSH, and the key saved before", () => {
    const link = registry.parseChangeRequestUrl(
      "https://bitbucket.acme.test/projects/WEB/repos/shop/pull-requests/7",
    )!.link;
    for (const remoteUrl of [
      "https://bitbucket.acme.test/scm/web/shop.git",
      "git@bitbucket.acme.test:web/shop.git",
    ]) {
      const canonicalKey = registry.repositoryKeyFromRemote(remoteUrl);
      expect(registry.canonicalRepositoryKey(canonicalKey)).toBe("bitbucket.acme.test/web/shop");
      expect(
        definition.isChangeRequestInRepository(
          {
            canonicalKey,
            displayName: canonicalKey.split("/").slice(1).join("/"),
            locator: { source: "git-remote", remoteName: "origin", remoteUrl },
          },
          link,
        ),
      ).toBe(true);
    }
    // Explicit SSH ports require a verified refined webUrl before admission.
    expect(
      definition.isChangeRequestInRepository(
        {
          canonicalKey: "bitbucket.acme.test/web/shop",
          displayName: "WEB/shop",
          locator: {
            source: "git-remote",
            remoteName: "origin",
            remoteUrl: "ssh://git@bitbucket.acme.test:7999/web/shop.git",
          },
        },
        link,
      ),
    ).toBe(false);
    expect(
      definition.isChangeRequestInRepository(
        {
          canonicalKey: "bitbucket.acme.test/web/shop",
          displayName: "WEB/shop",
          provider: definition.kind,
          webUrl: "https://bitbucket.acme.test/projects/WEB/repos/shop",
          locator: {
            source: "git-remote",
            remoteName: "origin",
            remoteUrl: "ssh://git@bitbucket.acme.test:7999/web/shop.git",
          },
        },
        link,
      ),
    ).toBe(true);
    // Another host may have a group named `scm`.
    expect(registry.canonicalRepositoryKey("git.acme.test/scm/web/shop")).toBe(
      "git.acme.test/scm/web/shop",
    );
  });

  it("enforces F06 exact-origin admission for repository membership and host reads", () => {
    const link = registry.parseChangeRequestUrl(
      "https://bitbucket.acme.test:8443/projects/WEB/repos/shop/pull-requests/7",
    )!.link;
    const own = {
      canonicalKey: "bitbucket.acme.test/web/shop",
      displayName: "WEB/shop",
      locator: {
        source: "git-remote" as const,
        remoteName: "origin",
        remoteUrl: "https://bitbucket.acme.test:8443/scm/web/shop.git",
      },
    };
    for (const admits of [
      definition.isChangeRequestInRepository,
      definition.canReadChangeRequestOnHost,
    ]) {
      expect(admits(own, link)).toBe(true);
      expect(admits({ ...own, locator: { ...own.locator, remoteName: "upstream" } }, link)).toBe(
        false,
      );
      expect(admits(own, { ...link, authority: "bitbucket.acme.test:9443" })).toBe(false);
      expect(admits(own, { ...link, repository: "web/other" })).toBe(false);
    }
  });

  it("isolates mounted installations and ports across HTTP and SSH origins", () => {
    const bb1Link = registry.parseChangeRequestUrl(
      "https://git.acme.test:8443/bb1/projects/WEB/repos/shop/pull-requests/7",
    )!.link;
    const bb2Link = registry.parseChangeRequestUrl(
      "https://git.acme.test:8443/bb2/projects/WEB/repos/shop/pull-requests/7",
    )!.link;
    const rootLink = registry.parseChangeRequestUrl(
      "https://git.acme.test:8443/projects/WEB/repos/shop/pull-requests/7",
    )!.link;
    const otherPortLink = registry.parseChangeRequestUrl(
      "https://git.acme.test:9443/bb1/projects/WEB/repos/shop/pull-requests/7",
    )!.link;

    expect(bb1Link.mount).toBe("/bb1");
    expect(bb2Link.mount).toBe("/bb2");
    expect(rootLink.mount).toBeUndefined();
    expect(
      registry.isSameChangeRequest(
        "https://git.acme.test:8443/bb1/projects/WEB/repos/shop/pull-requests/7",
        "https://git.acme.test:8443/bb2/projects/WEB/repos/shop/pull-requests/7",
      ),
    ).toBe(false);

    const httpMounted = {
      canonicalKey: "git.acme.test/web/shop",
      displayName: "WEB/shop",
      locator: {
        source: "git-remote" as const,
        remoteName: "origin",
        remoteUrl: "https://git.acme.test:8443/bb1/scm/web/shop.git",
      },
    };
    const sshMountedRefined = {
      canonicalKey: "git.acme.test/web/shop",
      displayName: "WEB/shop",
      webUrl: "https://git.acme.test:8443/bb1/projects/WEB/repos/shop",
      locator: {
        source: "git-remote" as const,
        remoteName: "origin",
        remoteUrl: "ssh://git@git.acme.test:7999/web/shop.git",
      },
    };
    const sshUnrefined = {
      canonicalKey: "git.acme.test/web/shop",
      displayName: "WEB/shop",
      locator: {
        source: "git-remote" as const,
        remoteName: "origin",
        remoteUrl: "ssh://git@git.acme.test:7999/web/shop.git",
      },
    };

    for (const admits of [
      definition.isChangeRequestInRepository,
      definition.canReadChangeRequestOnHost,
    ]) {
      for (const identity of [httpMounted, sshMountedRefined]) {
        expect(admits(identity, bb1Link)).toBe(true);
        expect(admits(identity, bb2Link)).toBe(false);
        expect(admits(identity, rootLink)).toBe(false);
        expect(admits(identity, otherPortLink)).toBe(false);
      }
      // Unrefined SSH remotes with an explicit port cannot claim any installation (even default-port root).
      const defaultRootLink = registry.parseChangeRequestUrl(
        "https://git.acme.test/projects/WEB/repos/shop/pull-requests/7",
      )!.link;
      expect(admits(sshUnrefined, bb1Link)).toBe(false);
      expect(admits(sshUnrefined, rootLink)).toBe(false);
      expect(admits(sshUnrefined, defaultRootLink)).toBe(false);
    }

    // Verified separate SSH hostname is admitted when refined to the Bitbucket Data Center webUrl,
    // and installation mount paths remain case-sensitive.
    const upperMountLink = registry.parseChangeRequestUrl(
      "https://git.acme.test:8443/Bitbucket/projects/WEB/repos/shop/pull-requests/7",
    )!.link;
    const lowerMountLink = registry.parseChangeRequestUrl(
      "https://git.acme.test:8443/bitbucket/projects/WEB/repos/shop/pull-requests/7",
    )!.link;
    const verifiedSeparateSsh = {
      canonicalKey: "git.acme.test/web/shop",
      displayName: "WEB/shop",
      provider: definition.kind,
      webUrl: "https://git.acme.test:8443/Bitbucket/projects/WEB/repos/shop",
      locator: {
        source: "git-remote" as const,
        remoteName: "origin",
        remoteUrl: "ssh://git@ssh.git.acme.test:7999/web/shop.git",
      },
    };
    expect(definition.isChangeRequestInRepository(verifiedSeparateSsh, upperMountLink)).toBe(true);
    expect(definition.isChangeRequestInRepository(verifiedSeparateSsh, lowerMountLink)).toBe(false);
    expect(
      definition.isChangeRequestInRepository(
        { ...verifiedSeparateSsh, provider: undefined },
        upperMountLink,
      ),
    ).toBe(false);
  });
});
