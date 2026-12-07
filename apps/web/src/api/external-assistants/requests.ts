import type {
  CreateExternalAssistantInput,
  UpdateExternalAssistantInput,
} from "@substrate/contracts/external-assistants";
import { readResult } from "@substrate/contracts/http-result";

import { api } from "../client";

const routes = api["external-assistants"];

export const listExternalAssistants = (signal?: AbortSignal) =>
  readResult(routes.list.$post({}, { init: { signal } }));
export const createExternalAssistant = (json: CreateExternalAssistantInput) =>
  readResult(routes.create.$post({ json }));
export const updateExternalAssistant = (json: UpdateExternalAssistantInput) =>
  readResult(routes.update.$post({ json }));
export const deleteExternalAssistant = (id: string) =>
  readResult(routes.delete.$post({ json: { id } }));
/** The whole key is in this response only. Callers keep it out of every cache. */
export const issueExternalAssistantKey = (id: string) =>
  readResult(routes.key.$post({ json: { id } }));
