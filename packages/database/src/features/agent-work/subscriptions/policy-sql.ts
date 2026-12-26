import { subscriptionPolicy, type SubscriptionKindPolicy } from "@substrate/contracts/agent-work";

import { agentSubscriptions } from "./subscriptions.schema";
import { sql } from "drizzle-orm";

/** Apply the precedence of subscriptionKindOf to stored rows. */
export function subscriptionPolicySql(key: keyof SubscriptionKindPolicy) {
  return sql<boolean>`case
    when ${agentSubscriptions.scope} = 'responsible' then ${subscriptionPolicy.responsible[key]}::boolean
    when ${agentSubscriptions.automaticSlot} is not null then ${subscriptionPolicy.thread_follow[key]}::boolean
    when ${agentSubscriptions.mode} = 'standing' then ${subscriptionPolicy.standing[key]}::boolean
    when ${agentSubscriptions.mode} = 'completion_watch' then ${subscriptionPolicy.completion_watch[key]}::boolean
    else ${subscriptionPolicy.observation[key]}::boolean
  end`;
}
