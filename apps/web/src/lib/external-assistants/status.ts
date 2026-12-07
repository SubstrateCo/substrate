import {
  externalProviderInfo,
  externalProviders,
  type ExternalAssistantConfiguration,
} from "@substrate/contracts/external-assistants";

import { actorIdentity } from "@/lib/actors/identity";

export type ExternalAssistantStatus = "off" | "not-connected" | "waiting" | "connected";

export const externalAssistantStatusLabels: Record<ExternalAssistantStatus, string> = {
  off: "Off",
  "not-connected": "Not connected",
  waiting: "Waiting for first contact",
  connected: "Connected",
};

/** Off wins: a disabled assistant cannot connect, whatever its key. */
export function externalAssistantStatus(
  assistant: Pick<ExternalAssistantConfiguration, "enabled" | "connection">,
): ExternalAssistantStatus {
  if (!assistant.enabled) return "off";
  if (!assistant.connection.keyPrefix) return "not-connected";
  return assistant.connection.lastSeenAt ? "connected" : "waiting";
}

/** An external assistant acts as an agent actor in the workspace. */
export function assistantActor({
  name,
  avatar,
}: Pick<ExternalAssistantConfiguration, "name" | "avatar">) {
  return actorIdentity({ type: "agent", name, avatar });
}

/** Providers in contract order. Only providers that join with a key can be added now. */
export const externalProviderChoices = externalProviders.map((provider) => ({
  provider,
  label: externalProviderInfo[provider].label,
  available: externalProviderInfo[provider].join === "key",
}));
