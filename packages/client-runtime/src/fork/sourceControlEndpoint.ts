export function authenticatedProviderEndpoint(
  host: string | null | undefined,
  kind?: string,
): string | null {
  const trimmed = host?.trim();
  if (!trimmed) return null;
  try {
    const hasScheme = /^https?:\/\//iu.test(trimmed);
    if (hasScheme && kind !== "bitbucket-data-center") return null;
    const endpoint = new URL(hasScheme ? trimmed : `https://${trimmed}`);
    if (
      (endpoint.protocol !== "https:" && endpoint.protocol !== "http:") ||
      endpoint.username ||
      endpoint.password ||
      endpoint.search ||
      endpoint.hash
    ) {
      return null;
    }
    if (kind === "bitbucket-data-center") {
      const rawWithoutScheme = hasScheme ? trimmed.replace(/^https?:\/\//iu, "") : trimmed;
      const slashIndex = rawWithoutScheme.indexOf("/");
      if (slashIndex >= 0) {
        const rawPath = rawWithoutScheme.slice(slashIndex).replace(/\/+$/u, "");
        const rawSegments = rawPath.slice(1).split("/");
        if (
          rawSegments.some((segment) => segment.length === 0 || segment === "." || segment === "..")
        ) {
          return null;
        }
      }
      const mount = endpoint.pathname.replace(/\/+$/u, "");
      if (mount === "" || mount === "/") return endpoint.origin;
      return `${endpoint.origin}${mount}`;
    }
    return endpoint.pathname !== "/" ? null : endpoint.origin;
  } catch {
    return null;
  }
}

export function publicationProviderEndpoint(input: {
  kind: string;
  host: string | null | undefined;
  organizationEndpoint?: string;
}): string | null {
  const authenticated = authenticatedProviderEndpoint(input.host, input.kind);
  if (!authenticated) return null;
  if (input.kind !== "azure-devops") return authenticated;
  try {
    const endpoint = new URL(input.organizationEndpoint ?? authenticated);
    if (
      endpoint.origin !== authenticated ||
      endpoint.username ||
      endpoint.password ||
      endpoint.search ||
      endpoint.hash ||
      (endpoint.hostname === "dev.azure.com" &&
        endpoint.pathname.split("/").filter(Boolean).length !== 1)
    )
      return null;
    return endpoint.toString().replace(/\/$/u, "");
  } catch {
    return null;
  }
}

export function repositoryLookupTarget(input: {
  kind: string;
  host: string | null | undefined;
  repository: string;
}): { readonly providerBaseUrl: string; readonly repository: string } | null {
  const endpoint = authenticatedProviderEndpoint(input.host, input.kind);
  if (!endpoint) return null;
  const repository = input.repository.trim().replace(/^\/+|\/+$/gu, "");
  if (input.kind !== "azure-devops") {
    return repository ? { providerBaseUrl: endpoint, repository } : null;
  }
  const [organization, project, ...parts] = repository.split("/");
  const azureRepository = parts.join("/");
  if (!organization || !project || !azureRepository) return null;
  return {
    providerBaseUrl: `${endpoint}/${organization}`,
    repository: `${project}/${azureRepository}`,
  };
}
