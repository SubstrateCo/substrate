import { type ApiInput, readResult } from "@substrate/contracts/http-result";
import type { UpdatePresencePreferences } from "@substrate/contracts/presence";

import { api } from "../client";

export const getPresencePreferences = async ({
  data,
  signal,
}: ApiInput<{ organizationId: string }>) =>
  (await readResult(api.presence.preferences.$get({ query: data }, { init: { signal } })))
    .preferences;

export const updatePresencePreferences = async ({
  data,
  signal,
}: ApiInput<UpdatePresencePreferences & { organizationId: string }>) =>
  (await readResult(api.presence.preferences.$patch({ json: data }, { init: { signal } })))
    .preferences;
