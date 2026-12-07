/** Hosted assistants that connect to the server over remote MCP. */
export const externalProviders = ["muse", "grok_bot", "openai_dots"] as const;
export type ExternalProvider = (typeof externalProviders)[number];

/** How the server tells an assistant that new work waits. Polling needs none of them. */
export const wakeChannelKinds = ["signal_url", "webhook", "mcp_event"] as const;
export type WakeChannelKind = (typeof wakeChannelKinds)[number];

/**
 * join: key, the owner pastes an API key into the provider. passcode_invite and oauth_invite,
 * the provider joins through an invite. wake: the channels the server can wake the provider
 * through now. The app shows a receiving step for each; a provider with none polls get_inbox.
 */
export const externalProviderInfo: Record<
  ExternalProvider,
  {
    label: string;
    join: "key" | "passcode_invite" | "oauth_invite";
    wake: readonly WakeChannelKind[];
  }
> = {
  muse: { label: "Muse", join: "key", wake: ["signal_url"] },
  // Grok polls from a routine. Webhook delivery is planned.
  grok_bot: { label: "Grok Bot", join: "key", wake: [] },
  // MCP events are planned with the OAuth invite.
  openai_dots: { label: "OpenAI Dots", join: "oauth_invite", wake: [] },
};

export const externalAssistantLimits = {
  perUser: 20,
  nameLength: 80,
  labelLength: 80,
  /** The same limit as an internal agent's instructions. */
  instructionsLength: 100_000,
} as const;

export const externalKeyPrefix = "sbx_";
/** The prefix, then 32 random bytes as unpadded base64url (43 characters). */
export const externalKeyPattern = /^sbx_[A-Za-z0-9_-]{43}$/;

export function isExternalKey(value: string): boolean {
  return externalKeyPattern.test(value);
}
