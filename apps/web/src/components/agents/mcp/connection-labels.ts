import {
  maxHarnessMcpServers,
  type McpConnection,
  type McpConnectionView,
} from "@substrate/contracts/harness-runtime";
import type { ManagedConnection } from "@substrate/contracts/mcp-connections";

import type { TagTone } from "@/components/feedback/badges/tag";
import { z } from "zod";

/** Maps a Zod error's issues into a `{ fieldPath: message }` lookup. */
export function zodFieldErrors(error: z.ZodError): Record<string, string> {
  return Object.fromEntries(error.issues.map((issue) => [issue.path.join("."), issue.message]));
}

/** Runs a Zod-backed builder and returns either the parsed value or per-field validation messages. */
export function parseFieldErrors<T>(
  parse: () => T,
): { ok: true; value: T } | { ok: false; errors: Record<string, string> } {
  try {
    return { ok: true, value: parse() };
  } catch (failure) {
    if (!(failure instanceof z.ZodError)) throw failure;
    return { ok: false, errors: zodFieldErrors(failure) };
  }
}

export function managedConnectionStatus(connection: ManagedConnection) {
  let authority = "Credential needed";
  if (connection.auth === "oauth")
    authority = connection.connected ? "Signed in" : "Sign in needed";
  else if (connection.auth === "none") authority = "No sign-in required";
  else if (connection.connected)
    authority = connection.tier === "personal" ? "Connected" : "Shared account";
  const count = connection.tools.length;
  const tools = count ? `${count} ${count === 1 ? "tool" : "tools"}` : "No tools selected";
  return `${authority} · ${tools}`;
}

export function connectionDetail(connection: McpConnection) {
  if (connection.transport === "stdio")
    return {
      kind: "Local",
      target: [connection.command, ...connection.args].join(" "),
    };
  const url = new URL(connection.url);
  return {
    kind: connection.transport === "sse" ? "Remote (SSE)" : "Remote",
    target: `${url.host}${url.pathname === "/" ? "" : url.pathname}`,
  };
}

export const usesOAuth = (connection: McpConnection) =>
  connection.transport !== "stdio" && connection.auth.type === "oauth";

export const needsSignIn = (view: McpConnectionView) =>
  usesOAuth(view.connection) && (view.signIn === "signed-out" || view.signIn === "expired");

export type ConnectionStatus = { label: string; tone: TagTone };

/** Undefined for a connection with nothing to sign in to or store. */
export function connectionStatus(view: McpConnectionView): ConnectionStatus | undefined {
  switch (view.signIn) {
    case "signed-in":
      return { label: "Signed in", tone: "success" };
    case "signed-out":
      return { label: "Sign in needed", tone: "warning" };
    case "expired":
      return { label: "Sign-in expired", tone: "warning" };
    case "not-required":
      break;
  }
  const { connection } = view;
  const secrets =
    connection.transport === "stdio" ? connection.secretEnvironment : connection.secretHeaders;
  if (!secrets.length) return undefined;
  if (secrets.some((name) => !view.storedSecrets.includes(name)))
    return { label: "Key needed", tone: "warning" };
  return {
    label: connection.transport === "stdio" ? "Secrets stored" : "API key stored",
    tone: "success",
  };
}

export const agentLimitReached = (views: readonly McpConnectionView[], agentId: string) =>
  views.filter((view) => view.agentIds.includes(agentId)).length >= maxHarnessMcpServers;

/**
 * Main's own error text, when it reads as a sentence. Electron adds the channel name before it,
 * and schema errors are JSON, so those show the fallback.
 */
export function mcpErrorMessage(error: Error | null, fallback: string) {
  if (!error) return fallback;
  const message = error.message
    .replace(/^Error invoking remote method '[^']*': /, "")
    .replace(/^\w*Error: /, "")
    .trim();
  if (!message || message.length > 300 || /[\n{[]/.test(message)) return fallback;
  return message;
}
