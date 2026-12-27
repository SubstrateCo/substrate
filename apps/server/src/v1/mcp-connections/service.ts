import type {
  CreateManagedConnection,
  ManagedConnection,
  UpdateManagedConnectionTools,
} from "@substrate/contracts/mcp-connections";
import { excelOAuthTenant } from "@substrate/contracts/mcp-connections/excel";
import { selectedGoogleWorkspaceServices } from "@substrate/contracts/mcp-connections/google";
import { AccessDeniedError, ConflictError, managedMcp, ValidationError } from "@substrate/database";
import type { Database } from "@substrate/database/trusted";

import {
  mcpBrowserCallbackPath,
  type McpBrowserHandoff,
} from "../../integrations/mcp/browser-handoff";
import { discoverManagedTools } from "../../integrations/mcp/dispatch";
import {
  startOAuth,
  completeOAuth,
  oauthHeaders,
  ManagedOAuthError,
} from "../../integrations/mcp/oauth";
import { openSecret, sealSecret } from "../../integrations/mcp/vault";
import type { WorkspaceScope } from "../../shared/scope/types";
import { ServiceError, serviceResult } from "../../shared/service-result";
import { headerSecrets, redactText } from "../mcp-gateway/redaction";
import { validateManagedDestination } from "./validation";

export function connectionView(connection: ManagedConnection): ManagedConnection {
  return {
    id: connection.id,
    name: connection.name,
    tier: connection.tier,
    endpoint: connection.endpoint,
    auth: connection.auth,
    headerName: connection.headerName,
    tools: connection.tools,
    agentIds: connection.agentIds,
    connected: connection.connected,
    canManage: connection.canManage,
    oauth: connection.oauth && {
      clientId: connection.oauth.clientId,
      authorizationUrl: connection.oauth.authorizationUrl,
      tokenUrl: connection.oauth.tokenUrl,
      scopes: connection.oauth.scopes,
    },
  };
}

export class ConnectionChangedError extends ServiceError {
  constructor() {
    super("CONFLICT", "The connection changed. Try again.");
  }
}

export async function upstream<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    if (error instanceof ConnectionChangedError) throw error;
    if (error instanceof ManagedOAuthError) {
      throw new ServiceError(
        error.code === "oauth_unavailable" ? "SERVICE_UNAVAILABLE" : "FORBIDDEN",
        error.code === "oauth_unavailable"
          ? "The provider is unavailable."
          : "Sign in to this connection again.",
      );
    }
    throw new ServiceError(
      "SERVICE_UNAVAILABLE",
      "The remote connection is unavailable or its response was rejected.",
    );
  }
}

export async function connectionHeaders(
  db: Database,
  owner: { organizationId: string; userId: string },
  connection: Awaited<ReturnType<typeof managedMcp.resolve>>,
): Promise<{ headers: Record<string, string>; grantVersion: number }> {
  try {
    excelOAuthTenant(connection);
    selectedGoogleWorkspaceServices(connection);
  } catch {
    throw new ServiceError("INVALID_INPUT", "Use the Excel or Google Workspace OAuth preset.");
  }
  if (connection.auth === "oauth")
    return upstream(() => oauthHeaders(db, { ...owner, connectionId: connection.id }));
  const grantVersion = connection.grantVersion;
  if (connection.auth === "none") return { headers: {}, grantVersion };
  if (!connection.encryptedSecret)
    throw new ServiceError("FORBIDDEN", "This connection needs a credential.");
  const secret = openSecret(
    owner.organizationId,
    connection.id,
    "credential",
    connection.encryptedSecret,
  );
  if (/[\r\n]/.test(secret)) throw new ServiceError("INVALID_INPUT", "Invalid credential.");
  if (connection.auth === "bearer")
    return { headers: { Authorization: `Bearer ${secret}` }, grantVersion };
  if (!connection.headerName) throw new ServiceError("INVALID_INPUT", "Missing credential header.");
  return { headers: { [connection.headerName]: secret }, grantVersion };
}

const expectedBrowserErrors = [
  ManagedOAuthError,
  AccessDeniedError,
  ConflictError,
  ValidationError,
  ServiceError,
] as const;

export function createManagedConnectionService({
  db,
  apiURL,
  mcpBrowserHandoff,
}: {
  db: Database;
  apiURL: string;
  mcpBrowserHandoff?: McpBrowserHandoff;
}) {
  const redirectUri = new URL("/api/v1/mcp-connections/oauth/callback", apiURL).href;
  const oauthRedirectUri = new URL(
    mcpBrowserHandoff ? mcpBrowserCallbackPath : "/api/v1/mcp-connections/oauth/callback",
    apiURL,
  ).href;
  const owner = (scope: WorkspaceScope) => ({
    organizationId: scope.organizationId,
    userId: scope.userId,
  });
  async function readTools(
    scope: WorkspaceScope,
    connection: Awaited<ReturnType<typeof managedMcp.resolve>>,
  ) {
    const { headers } = await connectionHeaders(db, owner(scope), connection);
    const tools = await upstream(() => discoverManagedTools(connection, headers));
    const secrets = headerSecrets(headers);
    return tools
      .filter((tool) => tool.readOnly && redactText(tool.name, secrets) === tool.name)
      .map(({ name, description }) => ({
        name,
        description: redactText(description ?? "", secrets).slice(0, 512),
      }));
  }
  return {
    list(scope: WorkspaceScope) {
      return serviceResult(async () => {
        const result = await managedMcp.list(db, owner(scope));
        return { ...result, oauthRedirectUri, connections: result.connections.map(connectionView) };
      });
    },
    create(scope: WorkspaceScope, input: CreateManagedConnection) {
      return serviceResult(async () => {
        validateManagedDestination(input);
        const id = crypto.randomUUID();
        const { secret, ...metadata } = input;
        if (secret && /[\r\n]/.test(secret))
          throw new ServiceError("INVALID_INPUT", "Invalid credential.");
        await managedMcp.create(db, {
          ...owner(scope),
          ...metadata,
          id,
          encryptedSecret: secret
            ? sealSecret(scope.organizationId, id, "credential", secret)
            : undefined,
        });
        return { ok: true as const, id };
      });
    },
    remove(scope: WorkspaceScope, connectionId: string) {
      return serviceResult(async () => {
        await managedMcp.remove(db, { ...owner(scope), connectionId });
        return { ok: true as const };
      });
    },
    assign(
      scope: WorkspaceScope,
      connectionId: string,
      input: { agentId: string; enabled: boolean },
    ) {
      return serviceResult(async () => {
        await managedMcp.assign(db, { ...owner(scope), connectionId, ...input });
        return { ok: true as const };
      });
    },
    rotate(scope: WorkspaceScope, connectionId: string, secret: string) {
      return serviceResult(async () => {
        if (/[\r\n]/.test(secret)) throw new ServiceError("INVALID_INPUT", "Invalid credential.");
        await managedMcp.rotate(db, {
          ...owner(scope),
          connectionId,
          encryptedSecret: sealSecret(scope.organizationId, connectionId, "credential", secret),
        });
        return { ok: true as const };
      });
    },
    disconnect(scope: WorkspaceScope, connectionId: string) {
      return serviceResult(async () => {
        await managedMcp.disconnect(db, { ...owner(scope), connectionId });
        return { ok: true as const };
      });
    },
    connect(scope: WorkspaceScope, connectionId: string) {
      return serviceResult(async () => {
        if (mcpBrowserHandoff) {
          const connection = await managedMcp.resolve(db, { ...owner(scope), connectionId });
          if (connection.auth !== "oauth")
            throw new ServiceError("INVALID_INPUT", "This connection does not use OAuth.");
          return mcpBrowserHandoff.create(
            scope.session.session,
            scope.organizationId,
            connectionId,
          );
        }
        return upstream(() =>
          startOAuth(db, {
            ...owner(scope),
            connectionId,
            sessionId: scope.session.session.id,
            redirectUri,
          }),
        );
      });
    },
    async browserStart(ticket: string) {
      try {
        return (await mcpBrowserHandoff?.start(ticket)) ?? null;
      } catch (error) {
        if (expectedBrowserErrors.some((ErrorType) => error instanceof ErrorType)) return null;
        throw error;
      }
    },
    async browserCallback(
      input: { state: string; code?: string; error?: string; issuer?: string },
      browser?: string,
    ) {
      try {
        return (await mcpBrowserHandoff?.complete(input, browser)) ?? false;
      } catch (error) {
        if (expectedBrowserErrors.some((ErrorType) => error instanceof ErrorType)) return false;
        throw error;
      }
    },
    callback(
      scope: WorkspaceScope,
      input: { state: string; code?: string; error?: string; issuer?: string },
    ) {
      return serviceResult(async () => {
        await upstream(() =>
          completeOAuth(db, {
            ...owner(scope),
            ...input,
            sessionId: scope.session.session.id,
            redirectUri,
          }),
        );
        return { ok: true as const };
      });
    },
    probe(scope: WorkspaceScope, connectionId: string) {
      return serviceResult(async () => {
        const context = owner(scope);
        const connection = await managedMcp.resolve(db, { ...context, connectionId });
        if (!connection.canManage && connection.auth !== "oauth")
          throw new ServiceError("FORBIDDEN", "Only the connection manager can probe it.");
        const tools = (await readTools(scope, connection)).filter(
          (tool) => connection.canManage || connection.tools.includes(tool.name),
        );
        const selection = connection.canManage
          ? await managedMcp.toolSelection(db, { ...context, connectionId })
          : undefined;
        return {
          tools: tools.map((tool) => tool.name),
          descriptions: Object.fromEntries(tools.map((tool) => [tool.name, tool.description])),
          revision: connection.revision,
          hasAssignedAgents: selection?.hasAssignedAgents ?? false,
        };
      });
    },
    updateTools(scope: WorkspaceScope, connectionId: string, input: UpdateManagedConnectionTools) {
      return serviceResult(async () => {
        const context = { ...owner(scope), connectionId };
        const { connection } = await managedMcp.toolSelection(db, context);
        if (connection.revision !== input.revision)
          throw new ServiceError("CONFLICT", "Connection changed. Probe it again before saving.");
        const available = await readTools(scope, connection);
        if (input.tools.some((tool) => !available.some(({ name }) => name === tool)))
          throw new ServiceError(
            "INVALID_INPUT",
            "Choose only available read tools. Probe this connection again.",
          );
        await managedMcp.updateTools(db, { ...context, ...input });
        return { ok: true as const };
      });
    },
  };
}
export type ManagedConnectionService = ReturnType<typeof createManagedConnectionService>;
