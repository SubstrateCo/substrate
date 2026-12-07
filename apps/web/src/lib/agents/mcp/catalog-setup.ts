import {
  catalogConnection,
  oauthClientSecretKey,
  type McpCatalogAuth,
  type McpCatalogEntry,
  type McpSecretValues,
} from "@substrate/contracts/harness-runtime";

import type { McpConnectionSaveInput } from "@/lib/desktop/agents/mcp-connections";

export type CatalogSetupValues = {
  /** The index of the chosen way to sign in, in entry.auth. */
  method: number;
  token: string;
  clientId: string;
  clientSecret: string;
};

export type CatalogSetupErrors = Partial<Record<"token" | "clientId" | "clientSecret", string>>;

export const emptyCatalogSetup = (): CatalogSetupValues => ({
  method: 0,
  token: "",
  clientId: "",
  clientSecret: "",
});

const oneLine = (value: string) => !/[\r\n\0]/.test(value);

/**
 * The connection and secrets to save for a catalog entry. A new connection has no ID; main
 * derives it from the name. signIn: the owner signs in in the browser after the save.
 */
export function catalogSetup(
  entry: McpCatalogEntry,
  values: CatalogSetupValues,
):
  | {
      connection: McpConnectionSaveInput;
      secrets: McpSecretValues;
      signIn: boolean;
      errors?: undefined;
    }
  | {
      connection?: undefined;
      secrets?: undefined;
      signIn?: undefined;
      errors: CatalogSetupErrors;
    } {
  const auth = entry.auth[values.method] ?? entry.auth[0];
  const errors: CatalogSetupErrors = {};
  const secrets: McpSecretValues = {};
  const token = values.token.trim();
  const clientId = values.clientId.trim();
  const clientSecret = values.clientSecret.trim();
  if (auth.type === "token") {
    if (!token) errors.token = `Enter your ${auth.label.toLowerCase()}.`;
    else if (!oneLine(token)) errors.token = "Use a value on one line.";
    else secrets[auth.header] = `${auth.prefix}${token}`;
  }
  if (auth.type === "oauth-client") {
    if (!clientId) errors.clientId = "Enter the client ID.";
    else if (!oneLine(clientId)) errors.clientId = "Use a value on one line.";
    if (!clientSecret && auth.clientSecret === "required")
      errors.clientSecret = "Enter the client secret.";
    else if (!oneLine(clientSecret)) errors.clientSecret = "Use a value on one line.";
    else if (clientSecret) secrets[oauthClientSecretKey] = clientSecret;
  }
  if (Object.keys(errors).length) return { errors };
  const connection = catalogConnection(entry, auth, {
    id: entry.id,
    clientId: clientId || undefined,
  });
  return { connection: { ...connection, id: undefined }, secrets, signIn: catalogSignsIn(auth) };
}

/** True when the owner signs in in the browser after saving. */
export const catalogSignsIn = (auth: McpCatalogAuth) =>
  auth.type === "oauth" || auth.type === "oauth-client";
