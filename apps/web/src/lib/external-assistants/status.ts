import {
  externalJoinKinds,
  externalProviderInfo,
  externalProviders,
  type ExternalAssistantConfiguration,
  type ExternalJoinKind,
} from "@substrate/contracts/external-assistants";

import { actorIdentity } from "@/lib/actors/identity";

export type ExternalAssistantStatus = "off" | "not-connected" | "waiting" | "connected";

export const externalAssistantStatusLabels: Record<ExternalAssistantStatus, string> = {
  off: "Off",
  "not-connected": "Not connected",
  waiting: "Waiting for first contact",
  connected: "Connected",
};

/**
 * Off wins: a disabled assistant cannot connect, whatever its credential. A key assistant waits
 * for its first call once it has a key; a sign-in assistant is connected once its owner allows it.
 */
export function externalAssistantStatus(
  assistant: Pick<ExternalAssistantConfiguration, "enabled" | "connection">,
): ExternalAssistantStatus {
  const { kind, connectedAt, keyPrefix, lastSeenAt } = assistant.connection;
  if (!assistant.enabled) return "off";
  if (kind === "oauth") return connectedAt ? "connected" : "not-connected";
  if (!keyPrefix) return "not-connected";
  return lastSeenAt ? "connected" : "waiting";
}

/** Where the assistant comes from: "Muse · Work account", or "Muse" without a label. */
export function assistantSource({
  provider,
  label,
}: Pick<ExternalAssistantConfiguration, "provider" | "label">) {
  const name = externalProviderInfo[provider].label;
  return label ? `${name} · ${label}` : name;
}

/** An external assistant acts as an agent actor in the workspace. */
export function assistantActor({
  name,
  avatar,
  provider,
}: Pick<ExternalAssistantConfiguration, "name" | "avatar" | "provider">) {
  return actorIdentity({ type: "agent", name, avatar, provider });
}

const joinDescriptions: Record<ExternalJoinKind, string> = {
  key: "Connect it with a key.",
  oauth: "Connect it by signing in.",
};

/** Providers in contract order, each with how it connects. */
export const externalProviderChoices = externalProviders.map((provider) => ({
  provider,
  label: externalProviderInfo[provider].label,
  description: joinDescriptions[externalProviderInfo[provider].join],
  available: externalJoinKinds.includes(externalProviderInfo[provider].join),
}));
