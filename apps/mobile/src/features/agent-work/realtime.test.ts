import type { RealtimeEvent } from "@substrate/contracts/realtime";

import { QueryClient, type QueryKey } from "@tanstack/react-query";

import { agentWorkKeys } from "./keys";
import { messagingKeys } from "@/features/messaging/keys";
import { createRealtimeCache } from "@/queries/realtime/cache";
import type { RealtimeChange } from "@/queries/realtime/targets";
import { afterEach, expect, test } from "bun:test";

const scope = { userId: "user-1", organizationId: "org-1" };
const settle = () => new Promise((resolve) => setTimeout(resolve, 20));
let client: QueryClient;
afterEach(() => client.clear());

const conversation = agentWorkKeys.conversation(scope, "c1");
const otherConversation = agentWorkKeys.conversation(scope, "c2");
const status = agentWorkKeys.status(scope);
const activity = agentWorkKeys.activity(scope, "a1");
const routines = agentWorkKeys.routines(scope, "a1");
const subscriptions = agentWorkKeys.subscriptions(scope, "a1");
const messages = messagingKeys.messages(scope, "c1");
const keys: QueryKey[] = [
  conversation,
  otherConversation,
  status,
  activity,
  routines,
  subscriptions,
  messages,
];

async function receive(detail: Partial<RealtimeChange>) {
  client = new QueryClient();
  for (const key of keys) client.setQueryData(key, {});
  const cache = createRealtimeCache({
    queryClient: client,
    ...scope,
    batchMs: 0,
    loadMessages: async () => [],
    loadTarget: async () => {
      throw new Error("not read");
    },
  });
  const event: RealtimeEvent = {
    version: 1,
    type: "change",
    id: crypto.randomUUID(),
    organizationId: scope.organizationId,
    domain: "agent-work",
    ...detail,
  };
  // SAFETY: the event literal above has type "change".
  cache.receive(event as RealtimeChange);
  await settle();
  return keys.filter((key) => client.getQueryState(key)?.isInvalidated);
}

test("a turn's own progress refreshes turns, status and activity, not routines or subscriptions", async () => {
  expect(await receive({ scope: "activity" })).toEqual([
    conversation,
    otherConversation,
    status,
    activity,
  ]);
});

test("another person's agent at work refreshes only that conversation's agent work", async () => {
  expect(
    await receive({ domain: "messaging", scope: "agent-presence", conversationId: "c1" }),
  ).toEqual([conversation]);
});
