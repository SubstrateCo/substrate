import type { CreateManagedConnection } from "@substrate/contracts/mcp-connections";
import { excelOAuthTenant } from "@substrate/contracts/mcp-connections/excel";
import { selectedGoogleWorkspaceServices } from "@substrate/contracts/mcp-connections/google";
import { isPublicAddress } from "@substrate/contracts/urls/public-address";

import { ServiceError } from "../../shared/service-result";
import { isIP } from "node:net";

/** Reject obvious non-public destinations before saving; transport rechecks and pins DNS. */
export function validateManagedDestination(input: CreateManagedConnection) {
  try {
    const excel = excelOAuthTenant(input);
    const google = selectedGoogleWorkspaceServices(input);
    if (input.auth === "oauth" && !excel && !google) throw new Error("Unsupported OAuth provider.");
    if (google && !input.secret) throw new Error("Missing client secret.");
  } catch {
    throw new ServiceError(
      "INVALID_INPUT",
      "Use the Excel OAuth preset or Google Workspace read-only preset.",
    );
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
  if (
    input.auth === "header" &&
    !/^(x-api-key|x-goog-api-key|api-key)$/i.test(input.headerName ?? "")
  )
    throw new ServiceError("INVALID_INPUT", "This credential header is not supported.");
}
