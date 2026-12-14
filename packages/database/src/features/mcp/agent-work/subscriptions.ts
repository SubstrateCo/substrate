import type { McpInput } from "@substrate/contracts/agent-tools/tools";

import type { RepositoryContext } from "../../../core/repository-context";
import type { SubscribingAgent } from "../../agent-work/subscriptions/subscriptions";
import { subscriptionTools } from "./agent-work";

export function mcpSubscriptionTools(
  ctx: RepositoryContext,
  agent: SubscribingAgent & { kind: "external" },
) {
  const tools = subscriptionTools(
    ctx,
    { organizationId: agent.organizationId, userId: agent.ownerUserId },
    agent.userAgentId,
    agent.kind,
  );
  return {
    subscribe: (input: McpInput<"subscribe">) => tools.subscribe(input),
    update_subscription: (input: McpInput<"update_subscription">) =>
      tools.updateSubscription(input),
    unsubscribe: (input: McpInput<"unsubscribe">) => tools.unsubscribe(input),
    list_subscriptions: (input: McpInput<"list_subscriptions">) => tools.listSubscriptions(input),
  };
}
