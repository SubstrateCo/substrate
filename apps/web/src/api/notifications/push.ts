import { readResult } from "@substrate/contracts/http-result";
import type { PushSubscriptionInput } from "@substrate/contracts/notifications/push";

import { api } from "../client";

const push = api.notifications.push;

export const getPushConfig = (signal?: AbortSignal) =>
  readResult(push.config.$get({}, { init: { signal } }));

export const savePushSubscription = (subscription: PushSubscriptionInput) =>
  readResult(push.subscription.$put({ json: subscription }));

export const deletePushSubscription = (endpoint: string) =>
  readResult(push.subscription.$delete({ json: { endpoint } }));
