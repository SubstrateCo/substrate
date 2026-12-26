import {
  environmentNameSchema,
  headerNameSchema,
  looksSecret,
  mcpConnectionSchema,
  mcpOAuthCallbackPort,
  mcpSecretScope,
  oauthClientSecretKey,
  type McpConnection,
  type McpConnectionAuth,
  type McpConnectionInput,
  type McpConnectionView,
  type McpSecretValues,
  type McpTransport,
} from "@substrate/contracts/harness-runtime";

import type { z } from "zod";

export type McpArgRow = { id: string; value: string };
/** An environment variable or request header. A secret row's value goes to the vault. */
export type McpValueRow = {
  id: string;
  key: string;
  value: string;
  secret: boolean;
  /** The name of the stored secret this row shows. A blank value keeps it. */
  savedKey?: string;
};

export type McpConnectionDraft = {
  name: string;
  catalogId?: string;
  transport: McpTransport;
  command: string;
  args: McpArgRow[];
  environment: McpValueRow[];
  url: string;
  headers: McpValueRow[];
  auth: "auto" | "none" | "oauth";
  clientId: string;
  clientSecret: string;
  clientSecretSaved: boolean;
  scopes: string;
  callbackPort: string;
  /** Where the stored secrets may go. They apply only while the draft stays in this scope. */
  savedScope?: string;
};

export type McpConnectionDraftErrors = {
  name?: string;
  command?: string;
  url?: string;
  clientId?: string;
  clientSecret?: string;
  scopes?: string;
  callbackPort?: string;
  args: Record<number, string>;
  environment: Record<number, string>;
  headers: Record<number, string>;
};

export const newArgRow = (value = ""): McpArgRow => ({ id: crypto.randomUUID(), value });

export const newValueRow = (
  key = "",
  value = "",
  options: { secret?: boolean; savedKey?: string } = {},
): McpValueRow => ({
  id: crypto.randomUUID(),
  key,
  value,
  secret: options.secret ?? false,
  savedKey: options.savedKey,
});

/** A name like API_KEY or Authorization turns the row into a secret. */
export const withRowKey = (row: McpValueRow, key: string): McpValueRow => ({
  ...row,
  key,
  secret: row.secret || looksSecret(key),
});

/** Stored secrets never follow a connection to another origin. */
const inSavedScope = (draft: McpConnectionDraft) =>
  draft.savedScope !== undefined && mcpSecretScope(draft) === draft.savedScope;

/** True when the row shows a stored secret that a blank value keeps. */
export const keepsSavedSecret = (draft: McpConnectionDraft, row: McpValueRow) =>
  inSavedScope(draft) && row.secret && !!row.savedKey && row.savedKey === row.key.trim();

/** True when a blank client secret keeps the stored one. */
export const keepsSavedClientSecret = (draft: McpConnectionDraft) =>
  inSavedScope(draft) && draft.clientSecretSaved;

export function draftFromConnection(
  view?: Pick<McpConnectionView, "connection" | "storedSecrets">,
): McpConnectionDraft {
  const connection = view?.connection;
  const stored = new Set(view?.storedSecrets ?? []);
  const rows = (plain: Record<string, string>, secret: string[]) => [
    ...Object.entries(plain).map(([key, value]) => newValueRow(key, value)),
    ...secret.map((key) =>
      newValueRow(key, "", { secret: true, savedKey: stored.has(key) ? key : undefined }),
    ),
  ];
  const stdio = connection?.transport === "stdio" ? connection : undefined;
  const remote = connection && connection.transport !== "stdio" ? connection : undefined;
  const oauth = remote?.auth.type === "oauth" ? remote.auth : undefined;
  const headers = remote ? rows(remote.headers, remote.secretHeaders) : [];
  const defaultAuth = remote?.catalogId || headers.length ? "none" : "auto";
  return {
    name: connection?.name ?? "",
    catalogId: connection?.catalogId,
    transport: connection?.transport ?? "http",
    command: stdio?.command ?? "",
    args: (stdio?.args ?? []).map(newArgRow),
    environment: stdio ? rows(stdio.environment, stdio.secretEnvironment) : [],
    url: remote?.url ?? "",
    headers,
    auth: oauth ? "oauth" : defaultAuth,
    clientId: oauth?.clientId ?? "",
    clientSecret: "",
    clientSecretSaved: stored.has(oauthClientSecretKey),
    scopes: oauth?.scopes?.join(" ") ?? "",
    callbackPort: oauth?.callbackPort ? String(oauth.callbackPort) : "",
    savedScope: connection && mcpSecretScope(connection),
  };
}

function connectionId(name: string) {
  return name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^[-_]+|-+$/g, "")
    .slice(0, 128);
}

export const secretValueMessage = "This looks like a secret. Turn on Secret.";
export const secretArgumentMessage =
  "This looks like a secret. Put it in an environment variable and turn on Secret.";
const portMessage = "Use a port from 1024 to 65535.";
const oneLineMessage = "Use a value on one line.";
const duplicateNameMessage = "Use each name once.";
const completeUrlMessage = "Enter a complete URL, like https://mcp.example.com/mcp.";
const longValueMessage = "Use 10,000 characters or fewer.";
const multiline = /[\r\n\0]/;
const reservedHeader = /^(host|content-length|content-type|accept|connection|mcp-.*)$/i;

const byCode = (
  code: z.core.$ZodIssue["code"],
  fallback: string,
  tooBig?: string,
  custom?: string,
) => {
  if (code === "custom" && custom) return custom;
  if (code === "too_big" && tooBig) return tooBig;
  return fallback;
};

function nameMessage(transport: McpTransport, key: string) {
  if (transport === "stdio") {
    if (!environmentNameSchema.safeParse(key).success)
      return "Use letters, numbers and underscores. Start with a letter or underscore.";
  } else if (!headerNameSchema.safeParse(key).success) {
    return "Use letters, numbers and hyphens.";
  } else if (reservedHeader.test(key)) {
    return "Substrate sets this header. Use another name.";
  }
  return looksSecret(key) ? "This name holds a secret. Turn on Secret." : "Check this name.";
}

type RowIndexes = { args: number[]; plain: Map<string, number>; secret: number[] };

function applyIssue(
  issue: z.core.$ZodIssue,
  draft: McpConnectionDraft,
  rows: RowIndexes,
  errors: McpConnectionDraftErrors,
) {
  const { code } = issue;
  const [field, at] = issue.path;
  const draftRows = draft.transport === "stdio" ? draft.environment : draft.headers;
  const rowErrors = draft.transport === "stdio" ? errors.environment : errors.headers;
  switch (field) {
    case "args":
      errors.args[rows.args[Number(at)] ?? 0] ??= byCode(
        code,
        "Check this argument.",
        longValueMessage,
        secretArgumentMessage,
      );
      return;
    case "environment":
    case "headers": {
      const key = String(at);
      const index = rows.plain.get(key) ?? 0;
      const value = draftRows[index]?.value;
      const fallback = value && looksSecret(value) ? secretValueMessage : oneLineMessage;
      rowErrors[index] ??=
        code === "invalid_key"
          ? nameMessage(draft.transport, key)
          : byCode(code, fallback, longValueMessage);
      return;
    }
    case "secretEnvironment":
    case "secretHeaders": {
      const limit = code === "too_big" && at === undefined ? Number(issue.maximum) : undefined;
      const index = rows.secret[limit ?? Number(at)];
      if (index === undefined) break;
      if (limit !== undefined) {
        const label = field === "secretHeaders" ? "headers" : "environment variables";
        rowErrors[index] ??= `Use ${limit} secret ${label} or fewer.`;
        return;
      }
      const row = draftRows[index];
      if (!row) break;
      rowErrors[index] ??=
        code === "custom" ? duplicateNameMessage : nameMessage(draft.transport, row.key);
      return;
    }
    case "id":
      errors.name ??= byCode(
        code,
        "Use at least one letter or number in the name.",
        undefined,
        "“substrate” is the built-in server. Choose another name.",
      );
      return;
    case "name":
      errors.name ??= byCode(code, "Enter a name.", "Use a name of 200 characters or fewer.");
      return;
    case "command":
      errors.command ??= byCode(
        code,
        "Enter the command that starts the server.",
        "Use a command of 2,000 characters or fewer.",
        secretArgumentMessage,
      );
      return;
    case "url":
      errors.url ??= byCode(
        code,
        completeUrlMessage,
        "Use a shorter URL.",
        "Use an http or https URL without a user name, password or fragment.",
      );
      return;
    case "auth":
      if (at === "clientId") errors.clientId ??= "Use a client ID of 500 characters or fewer.";
      else if (at === "callbackPort") errors.callbackPort ??= portMessage;
      else if (at === "scopes")
        errors.scopes ??=
          code === "too_big" && issue.path.length === 2
            ? "Use 50 scopes or fewer."
            : "Use scopes without quotes or backslashes. Separate them with spaces.";
      else errors.name ??= "Check the sign-in settings.";
      return;
    case undefined:
    default:
      break;
  }
  errors.name ??= "Check this connection's settings.";
}

function valueRows(draft: McpConnectionDraft, errors: Record<number, string>) {
  const rows = draft.transport === "stdio" ? draft.environment : draft.headers;
  // Header names ignore case. Variable names do not.
  const fold = (key: string) => (draft.transport === "stdio" ? key : key.toLowerCase());
  const seen = new Set<string>();
  const plain: Record<string, string> = {};
  const plainRows = new Map<string, number>();
  const secretNames: string[] = [];
  const secretRows: number[] = [];
  const secrets: McpSecretValues = {};
  rows.forEach((row, index) => {
    const key = row.key.trim();
    if (!key && !row.value && !row.savedKey) return;
    if (!key) {
      errors[index] = "Enter a name.";
      return;
    }
    if (seen.has(fold(key))) {
      errors[index] = duplicateNameMessage;
      return;
    }
    seen.add(fold(key));
    if (!row.secret) {
      plain[key] = row.value;
      plainRows.set(key, index);
      return;
    }
    secretNames.push(key);
    secretRows.push(index);
    if (multiline.test(row.value)) errors[index] = oneLineMessage;
    else if (row.value.length > 20000) errors[index] = "Use 20,000 characters or fewer.";
    else if (row.value) secrets[key] = row.value;
    else if (!keepsSavedSecret(draft, row)) errors[index] = "Enter a value.";
  });
  return { plain, plainRows, secretNames, secretRows, secrets };
}

function remoteAuth(
  draft: McpConnectionDraft,
  errors: McpConnectionDraftErrors,
  secrets: McpSecretValues,
): McpConnectionAuth {
  if (draft.auth !== "oauth") return { type: "none" };
  const auth: Extract<McpConnectionAuth, { type: "oauth" }> = { type: "oauth" };
  const clientId = draft.clientId.trim();
  if (clientId) {
    auth.clientId = clientId;
    if (multiline.test(draft.clientSecret)) errors.clientSecret = oneLineMessage;
    else if (draft.clientSecret) secrets[oauthClientSecretKey] = draft.clientSecret;
  }
  const scopes = draft.scopes.split(/\s+/).filter(Boolean);
  if (scopes.length) auth.scopes = scopes;
  const port = draft.callbackPort.trim();
  if (port && !/^\d+$/.test(port)) errors.callbackPort = portMessage;
  else if (port) auth.callbackPort = Number(port);
  // A registered app matches its redirect URI exactly, so its port must not change.
  else if (auth.clientId) auth.callbackPort = mcpOAuthCallbackPort;
  return auth;
}

const hasErrors = ({ args, environment, headers, ...fields }: McpConnectionDraftErrors) =>
  Object.values(fields).some(Boolean) ||
  [args, environment, headers].some((rows) => Object.keys(rows).length > 0);

/**
 * Checks a draft with the connection schema. secrets holds only values the owner typed: a blank
 * secret keeps the stored value, and main deletes secrets the connection no longer names.
 */
export function connectionFromDraft(
  draft: McpConnectionDraft,
  options: { id?: string; existingIds: readonly string[] },
):
  | { connection: McpConnection; secrets: McpSecretValues; errors?: undefined }
  | { connection?: undefined; secrets?: undefined; errors: McpConnectionDraftErrors } {
  const errors: McpConnectionDraftErrors = { args: {}, environment: {}, headers: {} };
  const id = options.id ?? connectionId(draft.name);
  if (!options.id && id && options.existingIds.includes(id))
    errors.name = "Another connection already has this name.";
  const rowErrors = draft.transport === "stdio" ? errors.environment : errors.headers;
  const values = valueRows(draft, rowErrors);
  const argRows = draft.args.flatMap((arg, index) => (arg.value.trim() ? [index] : []));
  const common = { id, name: draft.name, ...(draft.catalogId && { catalogId: draft.catalogId }) };
  // The schema's URL check throws on text that is not a URL, so such text never reaches it.
  const url = draft.url.trim();
  const parsable = URL.canParse(url);
  if (draft.transport !== "stdio" && !parsable)
    errors.url = url ? completeUrlMessage : "Enter the server's URL.";
  const candidate: McpConnectionInput =
    draft.transport === "stdio"
      ? {
          ...common,
          transport: "stdio",
          command: draft.command.trim(),
          args: argRows.map((index) => draft.args[index]!.value.trim()),
          environment: values.plain,
          secretEnvironment: values.secretNames,
        }
      : {
          ...common,
          transport: draft.transport,
          url: parsable ? url : "https://mcp.example.com/",
          headers: values.plain,
          secretHeaders: values.secretNames,
          auth: remoteAuth(draft, errors, values.secrets),
        };
  const parsed = mcpConnectionSchema.safeParse(candidate);
  if (!parsed.success) {
    const rows = { args: argRows, plain: values.plainRows, secret: values.secretRows };
    for (const issue of parsed.error.issues) applyIssue(issue, draft, rows, errors);
  }
  if (hasErrors(errors) || !parsed.success) return { errors };
  return { connection: parsed.data, secrets: values.secrets };
}
