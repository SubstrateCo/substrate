import type { SaveAgentTriggersInput, UpdateAgentInput } from "@substrate/contracts/agents";
import type { SaveAgentInput } from "@substrate/contracts/agents";
import type { CreateExternalAssistantInput } from "@substrate/contracts/external-assistants";
import { readResult } from "@substrate/contracts/http-result";

import { api } from "../client";

export const listAgents = (signal?: AbortSignal) =>
  readResult(api.agents.list.$post({ json: {} }, { init: { signal } }));
/** Creates a harness agent; `updateAgent` changes an agent of either kind. */
export const saveAgent = (json: SaveAgentInput) =>
  readResult(api.agents.actors.save.$post({ json }));
/** Changes only the supplied fields of an agent of either kind: every settings change. */
export const updateAgent = (json: UpdateAgentInput) =>
  readResult(api.agents.actors.update.$post({ json }));
/** Connects another provider's assistant as an external agent. */
export const createExternalAgent = (json: CreateExternalAssistantInput) =>
  readResult(api.agents.actors.external.$post({ json }));
export const deleteAgent = (id: string) =>
  readResult(api.agents.actors.delete.$post({ json: { id } }));
export const saveAgentTriggers = (json: SaveAgentTriggersInput) =>
  readResult(api.agents.actors.triggers.$post({ json }));
export const listAgentDevices = (signal: AbortSignal) =>
  readResult(api.agents.devices.$get({}, { init: { signal } }));
export const setAgentHomeDevice = (id: string, deviceId: string) =>
  readResult(api.agents.actors.home.$post({ json: { id, deviceId } }));
