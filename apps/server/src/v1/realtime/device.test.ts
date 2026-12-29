import { realtimeKeys, type RealtimeMessage } from "@substrate/contracts/realtime";

import { createRealtimeHub, type Change, type HubDependencies } from "./hub";
import { testReceiver } from "./test-support";
import { expect, test } from "bun:test";

test("device realtime filters live and replay hints by grants and strips all content references", async () => {
  let organizationIds = ["org-a"];
  let revoked = false;
  const deps: HubDependencies = {
    authenticate: async () =>
      revoked
        ? null
        : {
            ...testReceiver({ userId: "alice", organizationId: null, actorId: null }),
            device: { deviceId: "device", organizationIds },
          },
    recipients: async () => () => true,
    reportFailure: () => {
      throw new Error("Unexpected realtime failure");
    },
  };
  const hub = createRealtimeHub(deps);
  hub.setAvailable(true);
  const event = (domain: Change["domain"], org: string): Change => ({
    id: crypto.randomUUID(),
    audience: realtimeKeys.user("alice"),
    domain,
    workOrganizationId: org,
    messageId: "private-message",
    conversationId: "private-conversation",
    entityId: "private-entity",
  });
  await hub.publish(
    event("messaging", "org-a"),
    event("agent-work", "org-b"),
    event("agent-work", "org-a"),
    event("agents", "org-a"),
    event("organization", "org-a"),
    event("agents", "org-b"),
    { ...event("organization", "org-a"), audience: realtimeKeys.user("bob") },
  );
  const connection = await hub.reserve(new Headers(), null);
  expect(connection).toBeTruthy();
  const events: RealtimeMessage[] = [];
  await hub.open(connection!, {
    send: (data) => {
      events.push(JSON.parse(data));
      return data.length;
    },
    close: () => {},
    terminate: () => {},
    ping: () => {},
    bufferedAmount: () => 0,
  });
  const replay = JSON.stringify(events);
  expect(replay).not.toContain("private-");
  expect(replay).not.toContain("org-b");
  expect(replay).toContain("agent-work");
  events.length = 0;
  await hub.publish(
    event("messaging", "org-a"),
    event("agent-work", "org-b"),
    event("agent-work", "org-a"),
    event("agents", "org-a"),
    event("organization", "org-a"),
    event("agents", "org-b"),
    { ...event("organization", "org-a"), audience: realtimeKeys.user("bob") },
  );
  expect(events).toHaveLength(3);
  expect(events.slice(1).map((event) => "domain" in event && event.domain)).toEqual([
    "agents",
    "organization",
  ]);
  expect(events[0]).toMatchObject({ domain: "agent-work", workOrganizationId: "org-a" });
  expect(JSON.stringify(events)).not.toContain("private-");
  organizationIds = [];
  events.length = 0;
  await hub.publish(event("agent-work", "org-a"));
  expect(events).toEqual([]);
  revoked = true;
  expect(await hub.reserve(new Headers(), null)).toBeNull();
  hub.close(connection!);
  await hub.stop();
});
