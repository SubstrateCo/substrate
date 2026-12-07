import { agentAvatarCode } from "../agents/avatar.ts";
import { externalProviders } from "./providers.ts";
import { z } from "zod";

/**
 * The signed authorization request the consent page received, exactly as its query string. The
 * server verifies its signature before it reads anything in it.
 */
const oauthQuery = z.string().min(1).max(8192);

export const externalAssistantConsentInput = z.strictObject({ oauthQuery });
export type ExternalAssistantConsentInput = z.input<typeof externalAssistantConsentInput>;

export const externalAssistantConsentDecision = z.strictObject({
  oauthQuery,
  accept: z.boolean(),
});
export type ExternalAssistantConsentDecision = z.input<typeof externalAssistantConsentDecision>;

/** What the consent page shows. The client's name comes from the client itself. */
export const externalAssistantConsentContext = z.object({
  client: z.object({
    /** The name the client gives itself. Not verified. */
    name: z.string().nullable(),
    /** The origin of the client's metadata URL, which the server fetched over HTTPS. */
    origin: z.string(),
  }),
  workspace: z.object({ name: z.string() }),
  assistant: z.object({
    id: z.uuid(),
    name: z.string(),
    avatar: agentAvatarCode,
    provider: z.enum(externalProviders),
  }),
});
export type ExternalAssistantConsentContext = z.output<typeof externalAssistantConsentContext>;

/** Where the browser goes next: back to the client, with a code or a denial. */
export const externalAssistantConsentResult = z.object({ redirectUrl: z.url() });
export type ExternalAssistantConsentResult = z.output<typeof externalAssistantConsentResult>;
