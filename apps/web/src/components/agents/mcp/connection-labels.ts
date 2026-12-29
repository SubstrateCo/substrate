import {
  maxHarnessMcpServers,
  type McpConnection,
  type McpConnectionView,
} from "@substrate/contracts/harness-runtime";
import type { ManagedConnection } from "@substrate/contracts/mcp-connections";

import { useQuery } from "@tanstack/react-query";

import { useId, useState } from "react";

import type { TagTone } from "@/components/feedback/badges/tag";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { desktopMcpConnections } from "@/lib/desktop/agents/mcp-connections";
import { mcpCatalogLogosOptions, useMcpSignIn } from "@/queries/agents/mcp-connections";
import { toast } from "sonner";
import { z } from "zod";

export const scopeDescription = {
  personal: "Only your agents in this workspace can use these connections.",
  workspace: "Workspace members can use these connections with their agents.",
  desktop: "Only agents running on this desktop can use these connections.",
};

export function useCatalogLogos() {
  const { userId, organizationId } = useWorkspaceScope();
  return useQuery(mcpCatalogLogosOptions(userId, desktopMcpConnections(organizationId))).data;
}

export function signInPollInterval(openedAt: number | undefined) {
  return openedAt && Date.now() - openedAt < 10 * 60_000 ? 2000 : false;
}

/** Shared state + lifecycle for desktop MCP OAuth sign-in across manager and agent views. */
export function useDesktopSignIn(mutations: ReturnType<typeof useMcpSignIn>, onDone: () => void) {
  const [target, setTarget] = useState<{ id: string; name: string }>();
  const start = (id: string, name: string) => {
    setTarget({ id, name });
    mutations.signIn.mutate(id, {
      onSuccess: () => {
        toast.success(`Signed in to ${name}.`);
        setTarget(undefined);
        onDone();
      },
    });
  };
  const cancel = () => {
    if (target && mutations.signIn.isPending) mutations.cancelSignIn.mutate(target.id);
    setTarget(undefined);
    mutations.signIn.reset();
  };
  const retry = () => {
    if (target) start(target.id, target.name);
  };
  return { target, start, cancel, retry, clear: () => setTarget(undefined) };
}

/** Lightweight controlled text-field state + per-field validation errors for MCP editor dialogs. */
export function useFormFields<T extends Record<string, string>>(initial: T) {
  const id = useId();
  const [values, setValues] = useState(initial);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const set = <K extends keyof T>(key: K, value: string) =>
    setValues((current) => ({ ...current, [key]: value }));
  const bind = (key: keyof T & string) => ({
    id: `${id}-${key}`,
    value: values[key],
    error: errors[key],
    onChange: (value: string) => set(key, value),
  });
  return { id, values, errors, setErrors, set, bind };
}

export const zodFieldErrors = (error: z.ZodError): Record<string, string> =>
  Object.fromEntries(error.issues.map((issue) => [issue.path.join("."), issue.message]));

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
  const account = connection.googleAccount;
  if (account) {
    const level = account.access === "write" ? "Read and write" : "Read only";
    return [account.alias, account.email, connection.connected ? level : "Sign in needed"]
      .filter(Boolean)
      .join(" · ");
  }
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
    return { kind: "Local", target: [connection.command, ...connection.args].join(" ") };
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

const signInStatuses: Partial<Record<McpConnectionView["signIn"], ConnectionStatus>> = {
  "signed-in": { label: "Signed in", tone: "success" },
  "signed-out": { label: "Sign in needed", tone: "warning" },
  expired: { label: "Sign-in expired", tone: "warning" },
};

export function connectionStatus(view: McpConnectionView): ConnectionStatus | undefined {
  const oauth = signInStatuses[view.signIn];
  if (oauth) return oauth;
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

export function mcpErrorMessage(error: Error | null, fallback: string) {
  if (!error) return fallback;
  const message = error.message
    .replace(/^Error invoking remote method '[^']*': /, "")
    .replace(/^\w*Error: /, "")
    .trim();
  return !message || message.length > 300 || /[\n{[]/.test(message) ? fallback : message;
}
