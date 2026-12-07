/** Hosted assistants that connect to the server over remote MCP. */
export const externalProviders = ["muse", "grok_bot", "openai_dots"] as const;
export type ExternalProvider = (typeof externalProviders)[number];

/** How the server tells an assistant that new work waits. Polling needs none of them. */
export const wakeChannelKinds = ["signal_url", "webhook", "mcp_event"] as const;
export type WakeChannelKind = (typeof wakeChannelKinds)[number];

/** key: the owner pastes an API key into the provider. oauth: the owner signs in from the provider. */
export const externalJoinKinds = ["key", "oauth"] as const;
export type ExternalJoinKind = (typeof externalJoinKinds)[number];

/**
 * label: the assistant's product. app: where the owner adds the connector. join: how it connects.
 * wake: the channels the server can wake the provider through now. The app shows a receiving
 * step for each; a provider with none polls get_inbox.
 */
export const externalProviderInfo: Record<
  ExternalProvider,
  { label: string; app: string; join: ExternalJoinKind; wake: readonly WakeChannelKind[] }
> = {
  muse: { label: "Muse", app: "Muse", join: "key", wake: ["signal_url"] },
  // Grok polls from a routine; a second routine with a webhook trigger answers at once.
  grok_bot: { label: "Grok Bot", app: "Grok", join: "key", wake: ["webhook"] },
  // ChatGPT subscribes to MCP events by itself; Dots also polls get_inbox on its schedule.
  openai_dots: { label: "OpenAI Dots", app: "ChatGPT", join: "oauth", wake: ["mcp_event"] },
};

/** Whether the provider connects by OAuth sign-in instead of a key. */
export const joinsByOAuth = (provider: ExternalProvider) =>
  externalProviderInfo[provider].join === "oauth";

/** The providers that connect by OAuth sign-in. */
export const oauthProviders = externalProviders.filter(joinsByOAuth);

export const externalAssistantLimits = {
  perUser: 20,
  nameLength: 80,
  labelLength: 80,
  /** The same limit as an internal agent's instructions. */
  instructionsLength: 100_000,
} as const;

export const externalKeyPrefix = "sbx_";
/** The prefix, then 64 random letters: the Better Auth API-key plugin's default key body. */
export const externalKeyPattern = /^sbx_[A-Za-z]{64}$/;
/** How much of a key's start the server keeps to tell keys apart: the prefix and 8 letters. */
export const externalKeyStartLength = externalKeyPrefix.length + 8;

export function isExternalKey(value: string): boolean {
  return externalKeyPattern.test(value);
}
