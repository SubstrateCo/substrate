import { QueryClient, type QueryKey } from "@tanstack/react-query";

import { agentWorkInvalidations } from "./invalidation";
import { agentWorkKeys } from "./keys";
import { messagingKeys } from "@/features/messaging/keys";
import { queryKeys } from "@/queries/keys";
import { expect, test } from "bun:test";

const scope = { userId: "user", organizationId: "org" };
const conversation = crypto.randomUUID();

const cached: QueryKey[] = [
  agentWorkKeys.turn(scope, "t1"),
  queryKeys.needsYou(scope),
  messagingKeys.messages(scope, conversation),
  messagingKeys.messages(scope, "unrelated"),
  [...queryKeys.domain(scope, "tasks"), "detail", "project"],
  agentWorkKeys.turn({ ...scope, organizationId: "other-org" }, "t1"),
  agentWorkKeys.turn({ ...scope, userId: "other-user" }, "t1"),
];

function matched(keys: QueryKey[]) {
  const client = new QueryClient();
  for (const key of cached) client.setQueryData(key, []);
  const hits = new Set(
    keys.flatMap((queryKey) =>
      client
        .getQueryCache()
        .findAll({ queryKey })
        .map((query) => JSON.stringify(query.queryKey)),
    ),
  );
  client.clear();
  return cached.filter((key) => hits.has(JSON.stringify(key)));
}

test("an answer or command refreshes only this owner's agent work in this workspace", () => {
  expect(matched(agentWorkInvalidations(scope, { kind: "agent-work" }))).toEqual(
    cached.slice(0, 2),
  );
});

test("an approved reply refreshes its conversation's messages, not other conversations or tasks", () => {
  const keys = agentWorkInvalidations(scope, {
    kind: "approved",
    action: { tool: "reply", input: { body: "Hi", to: { conversationId: conversation } } },
  });
  expect(matched(keys)).toEqual(cached.slice(0, 3));
});

test("an approved task refreshes tasks, not messages", () => {
  const keys = agentWorkInvalidations(scope, {
    kind: "approved",
    action: { tool: "create_task", input: { projectId: conversation, title: "Follow up" } },
  });
  expect(matched(keys)).toEqual([...cached.slice(0, 2), cached[4]!]);
});

test("an approval whose action is hidden refreshes messages and records", () => {
  const keys = agentWorkInvalidations(scope, { kind: "approved", action: null });
  expect(matched(keys)).toEqual(cached.slice(0, 5));
});
