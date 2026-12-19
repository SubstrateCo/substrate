import type { SetExternalWebhookInput } from "@substrate/contracts/external-assistants";
import { readResult } from "@substrate/contracts/http-result";

import { api } from "../client";

const routes = api["external-assistants"];

// The agents' requests list, create, change and remove an assistant; these are its connection's.
/** The whole key is in this response only. Callers keep it out of every cache. */
export const issueExternalAssistantKey = (id: string) =>
  readResult(routes.key.$post({ json: { id } }));
/** The sender key is write-only: no response returns it. Keep it out of every cache. */
export const setExternalWebhook = (json: SetExternalWebhookInput) =>
  readResult(routes.webhook.$post({ json }));
export const deleteExternalWebhook = (id: string) =>
  readResult(routes.webhook.delete.$post({ json: { id } }));
export const testExternalWebhook = (id: string) =>
  readResult(routes.webhook.test.$post({ json: { id } }));
