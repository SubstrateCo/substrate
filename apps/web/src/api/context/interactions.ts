import {
  interactionDirectoryQuery,
  type InteractionDirectory,
} from "@substrate/contracts/context/interactions";
import { type ApiInput, readResult } from "@substrate/contracts/http-result";

import { api, get, jsonRequest } from "../client";

export const listInteractions = get(api.context.interactions.$get);
export const mutateInteraction = jsonRequest(api.context.interactions.mutations.$post);

export const getInteractionActivity = get(api.context.interactions.activity.$get);
export const getInteractionTimeline = get(api.context.interactions.timeline.$get);
export const getInteractionDirectory = ({ data, signal }: ApiInput<InteractionDirectory>) =>
  readResult(
    api.context.interactions.directory.$get(
      { query: interactionDirectoryQuery(data) },
      { init: { signal } },
    ),
  );
export const getInteractionRecord = get(api.context.interactions.record.$get);
export const getInteractionProfile = get(api.context.interactions.profile.$get);
