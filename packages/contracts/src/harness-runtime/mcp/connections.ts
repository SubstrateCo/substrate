import { harnessIdSchema } from "../kinds.ts";
import { z } from "zod";

/**
 * MCP connections live on the owner's home desktop. Configuration is plain data; secret values
 * (API keys, OAuth tokens, client secrets) stay in the desktop's encrypted vault and reach a
 * harness only when a session opens, never through the renderer or the server.
 */

export const substrateMcpServerId = "substrate";
const reservedMcpName = (value: string) =>
  ["substrate", "substrate-managed"].includes(
    value
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-"),
  );
export const mcpConnectionIdSchema = harnessIdSchema.refine((id) => !reservedMcpName(id));
const name = z
  .string()
  .trim()
  .min(1)
  .max(200)
  .refine((value) => !reservedMcpName(value));

const secretPattern =
  /token|secret|password|credential|api.?key|authorization|cookie|private.?key|bearer\s|-----BEGIN|\b(?:sk-|ghp_|github_pat_|AKIA)[A-Za-z0-9_-]{8,}/i;
/** True when a name or value looks like a credential and belongs in the vault. */
export const looksSecret = (value: string) => secretPattern.test(value);
const singleLine = (value: string) => !/[\r\n\0]/.test(value);
/** A plain setting. Values that look like credentials must be stored as secrets instead. */
const plainValue = z
  .string()
  .max(10000)
  .refine((value) => singleLine(value) && !looksSecret(value));
export const environmentNameSchema = z.string().regex(/^[a-zA-Z_][a-zA-Z0-9_]{0,127}$/);
export const headerNameSchema = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9-]{0,127}$/);
const reservedHeaders = /^(host|content-length|content-type|accept|connection|mcp-.*)$/i;
const userHeaderName = headerNameSchema.refine((header) => !reservedHeaders.test(header));
/** Names like API_KEY or Authorization always hold secrets. */
const plainName = <T extends z.ZodString | z.ZodType<string>>(schema: T) =>
  schema.refine((key) => !looksSecret(key));

const remoteUrl = z
  .url()
  .max(4000)
  .refine((value) => {
    // z.url() reports its own issue; refine still runs, so text that is not a URL fails here too.
    if (!URL.canParse(value)) return false;
    const url = new URL(value);
    return (
      ["http:", "https:"].includes(url.protocol) && !url.username && !url.password && !url.hash
    );
  });

const command = plainValue.pipe(z.string().min(1).max(2000));
const environment = z.record(plainName(environmentNameSchema), plainValue);
/** http is Streamable HTTP. sse is the deprecated HTTP+SSE transport. */
const remoteTransport = z.enum(["http", "sse"]);
const headers = z.record(plainName(userHeaderName), plainValue).superRefine((values, context) => {
  const seen = new Set<string>();
  for (const name of Object.keys(values)) {
    const folded = name.toLowerCase();
    if (seen.has(folded))
      context.addIssue({ code: "custom", path: [name], message: "Use each name once." });
    seen.add(folded);
  }
});

const scope = z.string().regex(/^[\x21\x23-\x5B\x5D-\x7E]{1,500}$/);
const mcpConnectionAuthSchema = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("none") }),
  z.strictObject({
    type: z.literal("oauth"),
    /** A client registered ahead of time. Without one, Substrate registers itself (RFC 7591). */
    clientId: z.string().trim().min(1).max(500).optional(),
    scopes: z.array(scope).max(50).optional(),
    /** A fixed loopback port, for providers that match the redirect URI exactly. */
    callbackPort: z.number().int().min(1024).max(65535).optional(),
  }),
]);

const common = {
  id: mcpConnectionIdSchema,
  name,
  /** The built-in catalog entry this connection came from. */
  catalogId: harnessIdSchema.optional(),
};
const stdioConnection = z.strictObject({
  ...common,
  transport: z.literal("stdio"),
  command,
  args: z.array(plainValue).max(200).default([]),
  environment: environment.default({}),
  /** Environment variables whose values are in the vault. */
  secretEnvironment: z.array(environmentNameSchema).max(100).default([]),
  auth: z.strictObject({ type: z.literal("none") }).default({ type: "none" }),
});
const remoteConnection = z.strictObject({
  ...common,
  transport: remoteTransport,
  url: remoteUrl,
  headers: headers.default({}),
  /** Request headers whose values are in the vault, such as Authorization. */
  secretHeaders: z.array(userHeaderName).max(50).default([]),
  auth: mcpConnectionAuthSchema.default({ type: "none" }),
});

type ParsedConnection = z.output<typeof stdioConnection> | z.output<typeof remoteConnection>;

/** A name is either a plain setting or a secret, once. Header names ignore case. */
function uniqueNames(connection: ParsedConnection, context: z.RefinementCtx) {
  const [plain, secrets, path] =
    connection.transport === "stdio"
      ? [Object.keys(connection.environment), connection.secretEnvironment, "secretEnvironment"]
      : [Object.keys(connection.headers), connection.secretHeaders, "secretHeaders"];
  const fold = (key: string) => (connection.transport === "stdio" ? key : key.toLowerCase());
  const seen = new Set(plain.map(fold));
  for (const [index, secret] of secrets.entries()) {
    if (seen.has(fold(secret)))
      context.addIssue({ code: "custom", path: [path, index], message: "Use each name once." });
    seen.add(fold(secret));
  }
}

export const mcpConnectionSchema = z
  .discriminatedUnion("transport", [stdioConnection, remoteConnection])
  .superRefine(uniqueNames);
export type McpConnection = z.output<typeof mcpConnectionSchema>;
export type McpConnectionInput = z.input<typeof mcpConnectionSchema>;
export type McpTransport = McpConnection["transport"];
export type McpConnectionAuth = z.output<typeof mcpConnectionAuthSchema>;

/** At most this many connections per organization on one desktop. */
export const maxMcpConnections = 100;
/** At most this many connections given to one agent. */
export const maxHarnessMcpServers = 50;

/**
 * Where a connection's secrets may go: this desktop, or one web origin (scheme, host and port).
 * Secrets stay with their scope. A save that moves a connection to another scope keeps only the
 * secrets it sends again. undefined when the URL can't be parsed.
 */
export function mcpSecretScope(target: { transport: McpTransport; url?: string }) {
  if (target.transport === "stdio") return "local";
  return target.url && URL.canParse(target.url) ? new URL(target.url).origin : undefined;
}

/** The vault key of an OAuth client secret. Not a valid header or variable name. */
export const oauthClientSecretKey = "oauth:client_secret";
const secretValue = z.string().min(1).max(20000).refine(singleLine);
/**
 * Secret values sent once from the renderer when the owner saves a connection. Keys are
 * secretEnvironment or secretHeaders names, or oauthClientSecretKey. null deletes the value; a
 * missing key keeps the stored one.
 */
export const mcpSecretValuesSchema = z
  .record(z.string().min(1).max(200), secretValue.nullable())
  .refine((values) => Object.keys(values).length <= 150);
export type McpSecretValues = z.infer<typeof mcpSecretValuesSchema>;

const mcpSignInStates = ["not-required", "signed-in", "signed-out", "expired"] as const;
export type McpSignInState = (typeof mcpSignInStates)[number];

export const mcpConnectionViewSchema = z.object({
  connection: mcpConnectionSchema,
  /** Names of secrets with a stored value. Values never leave the desktop's main process. */
  storedSecrets: z.array(z.string()),
  signIn: z.enum(mcpSignInStates),
  /** Agents in this organization that use the connection. */
  agentIds: z.array(z.string()),
  /** The server's own icon as a data URI, when it names one in its serverInfo. */
  icon: z
    .string()
    .regex(/^data:image\/(?:png|jpeg|webp|svg\+xml|x-icon);base64,[A-Za-z0-9+/=]+$/)
    .max(200_000)
    .nullable(),
  updatedAt: z.number(),
});
export type McpConnectionView = z.infer<typeof mcpConnectionViewSchema>;

export const mcpConnectionTestSchema = z.discriminatedUnion("status", [
  z.object({
    status: z.literal("connected"),
    serverName: z.string().optional(),
    tools: z.array(z.object({ name: z.string(), description: z.string().optional() })),
  }),
  z.object({ status: z.literal("sign-in-required"), message: z.string() }),
  z.object({ status: z.literal("failed"), message: z.string() }),
]);
export type McpConnectionTest = z.infer<typeof mcpConnectionTestSchema>;

/**
 * A connection as the agent host gives it to a harness session. credentials: the harness worker
 * asks the desktop for secret headers or environment when it opens the session. revision changes
 * with every saved edit, so a session reopens after its configuration or secrets change.
 */
export const harnessMcpServerSchema = z.discriminatedUnion("transport", [
  z.strictObject({
    id: mcpConnectionIdSchema,
    name,
    transport: z.literal("stdio"),
    command,
    args: z.array(plainValue).max(200).optional(),
    /** Plain settings only. Secret values come from the desktop when the session opens. */
    environment: environment.optional(),
    credentials: z.literal(true).optional(),
    revision: z.number().int().min(0).optional(),
  }),
  z.strictObject({
    id: mcpConnectionIdSchema,
    name,
    transport: remoteTransport,
    url: remoteUrl,
    headers: headers.optional(),
    credentials: z.literal(true).optional(),
    revision: z.number().int().min(0).optional(),
  }),
]);
export type HarnessMcpServer = z.infer<typeof harnessMcpServerSchema>;

/** What the harness worker asks the desktop for when a session opens or a token expires. */
export const mcpCredentialRequestSchema = z.strictObject({
  organizationId: harnessIdSchema,
  connectionId: mcpConnectionIdSchema,
  revision: z.number().int().min(0),
  /** The last credentials were rejected: refresh them before answering. */
  refresh: z.boolean().optional(),
});
export type McpCredentialRequest = z.infer<typeof mcpCredentialRequestSchema>;
export const mcpCredentialsSchema = z.discriminatedUnion("status", [
  z.strictObject({
    status: z.literal("ready"),
    headers: z.record(z.string(), z.string()),
    environment: z.record(z.string(), z.string()),
  }),
  z.strictObject({ status: z.literal("sign-in-required") }),
]);
export type McpCredentials = z.infer<typeof mcpCredentialsSchema>;

/** The runtime form of a saved connection. */
export function harnessMcpServer(connection: McpConnection, revision: number): HarnessMcpServer {
  if (connection.transport === "stdio") {
    const server: HarnessMcpServer = {
      id: connection.id,
      name: connection.name,
      transport: "stdio",
      command: connection.command,
      revision,
    };
    if (connection.args.length) server.args = connection.args;
    if (Object.keys(connection.environment).length) server.environment = connection.environment;
    if (connection.secretEnvironment.length) server.credentials = true;
    return server;
  }
  const server: HarnessMcpServer = {
    id: connection.id,
    name: connection.name,
    transport: connection.transport,
    url: connection.url,
    revision,
  };
  if (Object.keys(connection.headers).length) server.headers = connection.headers;
  if (connection.secretHeaders.length || connection.auth.type === "oauth")
    server.credentials = true;
  return server;
}
