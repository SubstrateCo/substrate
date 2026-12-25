import type {
  ownerUpdateSubscriptionInput,
  SubscriptionView,
} from "@substrate/contracts/agent-work";
import { type ApiInput, readResult } from "@substrate/contracts/http-result";

import { api, get, jsonRequest } from "../client";
import type { z } from "zod";

const routes = api["agent-work"].subscriptions;

export const listSubscriptions = get(routes.$get);

export const createSubscription = jsonRequest(routes.$post);

export const updateSubscription = ({
  data: { subscriptionId, ...json },
  signal,
}: ApiInput<
  z.input<typeof ownerUpdateSubscriptionInput> & { subscriptionId: string }
>): Promise<SubscriptionView> =>
  readResult(routes[":id"].$patch({ param: { id: subscriptionId }, json }, { init: { signal } }));

export const deleteSubscription = ({
  data: { subscriptionId, organizationId },
  signal,
}: ApiInput<{ subscriptionId: string; organizationId: string }>): Promise<void> =>
  readResult(
    routes[":id"].$delete(
      { param: { id: subscriptionId }, query: { organizationId } },
      { init: { signal } },
    ),
  ).then(() => undefined);

/** Asks the agent to choose a starter set of subscriptions. */
export const requestSubscriptionReview = ({
  data,
  signal,
}: ApiInput<{ organizationId: string; userAgentId: string }>): Promise<void> =>
  readResult(routes.review.$post({ json: data }, { init: { signal } })).then(() => undefined);
