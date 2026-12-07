import { QueryClient, QueryObserver } from "@tanstack/react-query";

import { realtimeTargets, type RealtimeChange } from "./targets";
import { meetingKeys } from "@/features/meetings/keys";
import { expect, test } from "bun:test";

const scope = { userId: "user", organizationId: "org" };
const change = (detail: Partial<RealtimeChange>): RealtimeChange => ({
  version: 1,
  type: "change",
  id: "event",
  organizationId: "org",
  domain: "meetings",
  ...detail,
});

test("a meeting hint without a conversation refreshes only rings, and never attention", () => {
  expect(realtimeTargets(change({}), scope.userId, scope.organizationId)).toEqual([
    { queryKey: meetingKeys.rings(scope) },
  ]);
});

test("a call starting refreshes that conversation's call button and its threads' buttons", () => {
  const targets = realtimeTargets(
    change({ conversationId: "channel", scope: "session" }),
    scope.userId,
    scope.organizationId,
  );
  expect(targets).toEqual([{ queryKey: meetingKeys.meeting(scope, "channel") }]);
});

test("a change inside a call is read again only by the session in it", () => {
  const client = new QueryClient();
  const joined = new QueryObserver(client, {
    queryKey: meetingKeys.meeting(scope, "channel"),
    queryFn: async () => ({}),
    enabled: false,
    meta: { meetingParticipant: "me" },
  });
  const header = new QueryObserver(client, {
    queryKey: meetingKeys.meeting(scope, "channel", "thread"),
    queryFn: async () => ({}),
    enabled: false,
  });
  const stop = [joined.subscribe(() => {}), header.subscribe(() => {})];
  const targets = realtimeTargets(
    change({ conversationId: "channel", scope: "call" }),
    scope.userId,
    scope.organizationId,
  );
  const refetched = targets
    .filter((target) => target.refetchType !== "none")
    .flatMap((target) =>
      client
        .getQueryCache()
        .findAll({ queryKey: target.queryKey, predicate: target.predicate })
        .map((query) => query.queryKey),
    );
  expect(refetched).toEqual([meetingKeys.meeting(scope, "channel")]);
  for (const unsubscribe of stop) unsubscribe();
  client.clear();
});
