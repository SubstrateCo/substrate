import type { CreateManagedConnection } from "@substrate/contracts/mcp-connections";
import { excelOAuthTenant } from "@substrate/contracts/mcp-connections/excel";
import { isPublicAddress } from "@substrate/contracts/urls/public-address";

import { ServiceError } from "../../shared/service-result";
import { isIP } from "node:net";

/** Reject obvious non-public destinations before saving; transport rechecks and pins DNS. */
export function validateManagedDestination(input: CreateManagedConnection) {
  try {
    excelOAuthTenant(input);
  } catch {
    throw new ServiceError("INVALID_INPUT", "Use the tenant-specific Excel OAuth preset.");
  }
  const endpoints = [
    input.endpoint,
    ...(input.oauth ? [input.oauth.authorizationUrl, input.oauth.tokenUrl] : []),
  ];
  for (const endpoint of endpoints) {
    const url = new URL(endpoint);
    const host = url.hostname.replace(/^\[|\]$/g, "").toLowerCase();
    const localHostname = host === "localhost" || /\.(localhost|local|internal)$/.test(host);
    const nonPublicAddress = isIP(host) !== 0 && !isPublicAddress(host);
    if (host.endsWith(".") || localHostname || nonPublicAddress)
      throw new ServiceError("INVALID_INPUT", "Use a public HTTPS destination.");
  }
  if (input.oauth) {
    const { authorizationUrl, tokenUrl } = input.oauth;
    const googleResource = /^https:\/\/[a-z0-9-]+mcp\.googleapis\.com\/mcp\/v1$/.test(
      input.endpoint,
    );
    const googleLogin = new URL(authorizationUrl).hostname === "accounts.google.com";
    const googleToken = new URL(tokenUrl).hostname === "oauth2.googleapis.com";
    const trustedGoogle =
      googleResource &&
      authorizationUrl === "https://accounts.google.com/o/oauth2/v2/auth" &&
      tokenUrl === "https://oauth2.googleapis.com/token";
    if ((googleResource || googleLogin || googleToken) && !trustedGoogle)
      throw new ServiceError("INVALID_INPUT", "Use a Google MCP endpoint with Google OAuth.");
  }
  if (
    input.auth === "header" &&
    !/^(x-api-key|x-goog-api-key|api-key)$/i.test(input.headerName ?? "")
  )
    throw new ServiceError("INVALID_INPUT", "This credential header is not supported.");
}
