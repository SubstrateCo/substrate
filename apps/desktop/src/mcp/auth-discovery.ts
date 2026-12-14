import { catalogTokenForUrl } from "@substrate/contracts/harness-runtime";

import type { ProbeResult } from "./connection-probe.ts";
import {
  discoverAuthorizationServerMetadata,
  discoverOAuthProtectedResourceMetadata,
} from "@modelcontextprotocol/sdk/client/auth.js";
import {
  checkResourceAllowed,
  resourceUrlFromServerUrl,
} from "@modelcontextprotocol/sdk/shared/auth-utils.js";
import type { FetchLike } from "@modelcontextprotocol/sdk/shared/transport.js";

const discoveryTimeoutMs = 8_000;

/** Discover without registering a client, opening the browser, or forwarding request headers. */
async function discoverOAuth(
  url: string,
  resourceMetadataUrl: URL | undefined,
  fetchFn: FetchLike,
) {
  const resourceMetadata = await discoverOAuthProtectedResourceMetadata(
    url,
    { resourceMetadataUrl },
    fetchFn,
  ).catch(() => undefined);
  if (!resourceMetadata && !resourceMetadataUrl) {
    const base = new URL("/", url);
    const metadata = await discoverAuthorizationServerMetadata(base, { fetchFn });
    if (
      !metadata?.authorization_endpoint ||
      !metadata.token_endpoint ||
      new URL(metadata.issuer).href !== base.href
    )
      return;
    return { authorizationServerUrl: base.href, authorizationServerMetadata: metadata };
  }
  const authorizationServerUrl = resourceMetadata?.authorization_servers?.[0];
  if (!resourceMetadata || !authorizationServerUrl) return;
  if (
    !checkResourceAllowed({
      requestedResource: resourceUrlFromServerUrl(url),
      configuredResource: resourceMetadata.resource,
    })
  )
    return;
  return {
    resourceMetadata,
    authorizationServerUrl,
    resourceMetadataUrl: resourceMetadataUrl?.href,
  };
}

export async function discoverAuth(
  url: string,
  challenge: ProbeResult["challenge"],
  ownerSignal: AbortSignal,
  request: FetchLike = fetch,
) {
  const scheme = challenge?.scheme;
  if (scheme === "basic") return { credentialsRequired: scheme } as const;
  if (challenge && (!scheme || scheme === "bearer")) {
    const signal = AbortSignal.any([ownerSignal, AbortSignal.timeout(discoveryTimeoutMs)]);
    const discovery = await discoverOAuth(url, challenge.resourceMetadataUrl, (input, init) =>
      request(input, { ...init, signal }),
    ).catch(() => undefined);
    ownerSignal.throwIfAborted();
    if (discovery) return { discovery, scopes: challenge.scope?.split(/\s+/).filter(Boolean) };
  }
  if (catalogTokenForUrl(url)) return { credentialsRequired: "catalog" } as const;
  if (scheme === "bearer" && !challenge?.resourceMetadataUrl)
    return { credentialsRequired: scheme } as const;
  return undefined;
}
