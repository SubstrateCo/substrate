import {
  externalJoinKinds,
  externalProviderInfo,
  externalProviders,
  type ExternalAssistantConfiguration,
  type ExternalJoinKind,
} from "@substrate/contracts/external-assistants";

import { assistantSetup } from "./connection-steps";
import { actorIdentity } from "@/lib/actors/identity";

export type ExternalAssistantStatus =
  | "off"
  | "not-connected"
  | "waiting"
  | "setup-incomplete"
  | "connected";

export const externalAssistantStatusLabels: Record<ExternalAssistantStatus, string> = {
  off: "Off",
  "not-connected": "Not connected",
  waiting: "Waiting for first contact",
  "setup-incomplete": "Setup not finished",
  connected: "Connected",
};

type StatusSource = Pick<
  ExternalAssistantConfiguration,
  "provider" | "enabled" | "verifiedAt" | "connection"
>;

/**
 * Off wins: a disabled assistant cannot connect, whatever its credential. A key assistant waits
 * for its first call once it has a key; a sign-in assistant is connected once its owner allows it.
 * A connected assistant whose setup checklist (`assistantSetup`) still has an open line has not
 * finished setup.
 */
export function externalAssistantStatus(assistant: StatusSource): ExternalAssistantStatus {
  const { kind, keyPrefix } = assistant.connection;
  if (!assistant.enabled) return "off";
  const setup = assistantSetup(assistant);
  if (setup.connected) return setup.complete ? "connected" : "setup-incomplete";
  if (kind === "key" && keyPrefix) return "waiting";
  return "not-connected";
}

/** Whether the assistant can read and answer now, whether or not its setup is finished. */
export const assistantReachable = (assistant: StatusSource) => {
  const status = externalAssistantStatus(assistant);
  return status === "connected" || status === "setup-incomplete";
};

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
