import { agentAvatarCode } from "../agents/avatar.ts";
import { externalProviders } from "./providers.ts";
import { z } from "zod";

/**
 * The signed authorization request the consent page received, exactly as its query string. The
 * server verifies its signature before it reads anything in it.
 */
const oauthQuery = z.string().min(1).max(8192);

/**
 * The web pages of an assistant's sign-in carry the provider's signed request in this one search
 * parameter, as base64url of its raw query string. A router parses and rewrites ordinary search
 * parameters (it drops unknown keys and re-encodes repeated or JSON-like values), which breaks a
 * signature over the exact bytes; one opaque string passes through unchanged.
 */
export const signedRequestParam = "oauth";

/** The raw signed query string as the `oauth` parameter's value. */
export function encodeSignedRequest(query: string): string {
  const bytes = new TextEncoder().encode(query);
  return btoa(String.fromCharCode(...bytes))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replace(/=+$/, "");
}

/** The raw signed query string back from the `oauth` parameter, or undefined if it is not one. */
export function decodeSignedRequest(value: string | undefined): string | undefined {
  if (!value || !/^[A-Za-z0-9_-]+$/.test(value)) return undefined;
  try {
    const binary = atob(value.replaceAll("-", "+").replaceAll("_", "/"));
    const query = new TextDecoder("utf-8", { fatal: true }).decode(
      Uint8Array.from(binary, (character) => character.charCodeAt(0)),
    );
    const params = new URLSearchParams(query);
    return params.has("sig") && params.has("ba_param") ? query : undefined;
  } catch {
    return undefined;
  }
}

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

/**
 * Whether this exact string is a signed request the provider accepts now: `expired` when its
 * signature would hold but its time is up, `used` when an Allow or Cancel already decided it,
 * `invalid` for anything else. Nothing more is told.
 */
export const signedRequestStatuses = ["valid", "expired", "used", "invalid"] as const;
export const externalAssistantRequestStatus = z.object({ status: z.enum(signedRequestStatuses) });
export type ExternalAssistantRequestStatus = z.output<typeof externalAssistantRequestStatus>;

/** Where the browser goes next: back to the client, with a code or a denial. */
export const externalAssistantConsentResult = z.object({ redirectUrl: z.url() });
export type ExternalAssistantConsentResult = z.output<typeof externalAssistantConsentResult>;
