import type { ExternalAssistantConsentDecision } from "@substrate/contracts/external-assistants";
import { readResult } from "@substrate/contracts/http-result";

import { api } from "../client";

const routes = api["external-assistants"].oauth;

/** Whether a signed request is one the provider accepts now. Public: no session needed. */
export const readRequestStatus = (oauthQuery: string, signal?: AbortSignal) =>
  readResult(routes["request-status"].$post({ json: { oauthQuery } }, { init: { signal } }));
/** What the consent page shows for the signed request in its own query string. */
export const readConsentContext = (oauthQuery: string, signal?: AbortSignal) =>
  readResult(routes["consent-context"].$post({ json: { oauthQuery } }, { init: { signal } }));
/** Allows or cancels; the result says where the browser goes next. */
export const decideConsent = (json: ExternalAssistantConsentDecision) =>
  readResult(routes.consent.$post({ json }));
/** Ends a sign-in connection: the assistant must sign in again. */
export const disconnectExternalAssistant = (id: string) =>
  readResult(routes.disconnect.$post({ json: { id } }));
