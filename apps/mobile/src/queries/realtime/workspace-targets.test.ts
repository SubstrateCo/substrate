import type { RealtimeEvent } from "@substrate/contracts/realtime";

import { QueryClient } from "@tanstack/react-query";

import { queryKeys } from "../keys";
import { createRealtimeCache } from "./cache";
import type { RealtimeChange } from "./targets";
import { messagingKeys } from "@/features/messaging/keys";
import { afterEach, expect, test } from "bun:test";

const scope = { userId: "user-1", organizationId: "org-1" };
const settle = () => new Promise((resolve) => setTimeout(resolve, 20));
let client: QueryClient;
afterEach(() => client.clear());

const attention = queryKeys.attention(scope.userId);
const focus = queryKeys.attentionFocus(scope);
const needsYou = queryKeys.needsYou(scope);
const turns = [...queryKeys.agentWork(scope), "turn", "turn-1"];
const apps = queryKeys.apps(scope);
const notifications = [...queryKeys.notifications(scope), "list"];
const preferences = queryKeys.notificationPreferences(scope.userId);
const unread = messagingKeys.unread(scope);
const keys = [attention, focus, needsYou, turns, apps, notifications, preferences, unread];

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
    domain: "attention",
    ...detail,
  };
  // SAFETY: the event literal above has type "change".
  cache.receive(event as RealtimeChange);
  await settle();
  return keys.filter((key) => client.getQueryState(key)?.isInvalidated);
}

test("an attention hint of this workspace refreshes the count and its Focus list", async () => {
  expect(await receive({ domain: "attention", workOrganizationId: "org-1" })).toEqual([
    attention,
    focus,
  ]);
});

test("an attention hint of another workspace refreshes only the account count", async () => {
  expect(await receive({ domain: "attention", workOrganizationId: "org-2" })).toEqual([attention]);
});

test("a notification refreshes the notification lists, the Inbox count and its Focus list", async () => {
  expect(await receive({ domain: "notifications" })).toEqual([attention, focus, notifications]);
});

test("a time zone or muting change refreshes the preferences, the Inbox count and Focus", async () => {
  expect(await receive({ domain: "notification-preferences" })).toEqual([
    attention,
    focus,
    preferences,
  ]);
});

test("agent work refreshes Needs you, the Inbox count and Focus; a turn's own progress refreshes neither", async () => {
  expect(await receive({ domain: "agent-work" })).toEqual([attention, focus, needsYou, turns]);
  expect(await receive({ domain: "agent-work", scope: "activity" })).toEqual([turns]);
  expect(await receive({ domain: "agent-work", scope: "host" })).toEqual([turns]);
});

test("agent work of another workspace refreshes only the account count", async () => {
  expect(await receive({ domain: "agent-work", workOrganizationId: "org-2" })).toEqual([attention]);
});

test("an organization change refreshes the one enabled-apps read the shell uses", async () => {
  expect(await receive({ domain: "organization" })).toContainEqual(apps);
});

test("a new message or a read leaves attention to the notifications hint its write sends", async () => {
  const changed = await receive({
    domain: "messaging",
    scope: "read",
  });
  expect(changed).toEqual([unread]);
});
