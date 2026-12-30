import type { AnalyticsEvent, MessageAnalyticsFact } from "@substrate/database";

import { createAnalytics } from "./analytics";
import { expect, spyOn, test } from "bun:test";
import type { PostHog } from "posthog-node";

function recorder() {
  const captured: Parameters<PostHog["capture"]>[0][] = [];
  const users: Parameters<PostHog["identify"]>[0][] = [];
  const organizations: Parameters<PostHog["groupIdentify"]>[0][] = [];
  return {
    captured,
    users,
    organizations,
    client: {
      capture: (event: Parameters<PostHog["capture"]>[0]) => {
        captured.push(event);
      },
      identify: (user: Parameters<PostHog["identify"]>[0]) => {
        users.push(user);
      },
      groupIdentify: (organization: Parameters<PostHog["groupIdentify"]>[0]) => {
        organizations.push(organization);
      },
    },
  };
}

const event: AnalyticsEvent = {
  event: "agent_created",
  id: "agent-1",
  timestamp: new Date("2026-12-09T12:00:00Z"),
  userId: "owner",
  organizationId: "org",
  properties: { agent_id: "agent-1", enabled: true },
};

const fact: MessageAnalyticsFact = {
  kind: "message",
  event: "message_sent",
  id: "message-1",
  timestamp: event.timestamp,
  organizationId: "org",
  message: {
    id: "message-1",
    conversationId: "conversation",
    conversationOrganizationId: "org",
    conversationType: "channel",
    private: false,
    subjectEntityId: null,
    authorActorEntityId: "actor",
    threadId: null,
    originTurnId: null,
    referencedAgentIds: [],
    attachmentCount: 0,
    system: false,
  },
};

test("creation identifies people and organization groups; events reuse the same IDs across workspaces", () => {
  const r = recorder();
  const analytics = createAnalytics(r.client);
  analytics.identifyUser({
    id: "owner",
    name: "Workspace Owner",
    email: "owner@example.com",
    createdAt: event.timestamp,
  });
  analytics.identifyOrganization(
    {
      id: "org",
      name: "Example Workspace",
      slug: "example",
      createdAt: event.timestamp,
    },
    "owner",
  );
  analytics.track([event, event, { ...event, organizationId: "other-org" }]);
  expect(r.users).toEqual([
    {
      distinctId: "owner",
      properties: {
        name: "Workspace Owner",
        email: "owner@example.com",
        $set_once: { created_at: event.timestamp.toISOString() },
      },
    },
  ]);
  expect(r.organizations).toEqual([
    {
      groupType: "organization",
      groupKey: "org",
      distinctId: "owner",
      properties: {
        name: "Example Workspace",
        slug: "example",
        created_at: event.timestamp.toISOString(),
      },
    },
  ]);
  expect(r.captured[0]).toMatchObject({
    distinctId: "owner",
    groups: { organization: "org" },
    timestamp: event.timestamp,
    properties: { user_id: "owner", organization_id: "org", agent_id: "agent-1", enabled: true },
  });
  expect(r.captured[2]).toMatchObject({
    distinctId: "owner",
    groups: { organization: "other-org" },
  });
  expect(r.captured[0]!.uuid).toBe(r.captured[1]!.uuid);
  expect(r.captured[0]!.uuid).toMatch(
    /^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-a[0-9a-f]{3}-[0-9a-f]{12}$/,
  );
});

test("ID-only tracking does not suppress later creation profiles", () => {
  const r = recorder();
  const analytics = createAnalytics(r.client);
  analytics.track([event]);
  analytics.identifyUser({ id: "owner", name: "Owner", email: "owner@example.com" });
  analytics.identifyOrganization(
    { id: "org", name: "Workspace", slug: "workspace", createdAt: event.timestamp },
    "owner",
  );
  analytics.track([event]);
  expect(r.users).toEqual([
    { distinctId: "owner", properties: undefined },
    {
      distinctId: "owner",
      properties: { name: "Owner", email: "owner@example.com" },
    },
  ]);
  expect(r.organizations).toEqual([
    {
      groupType: "organization",
      groupKey: "org",
      distinctId: "owner",
      properties: {
        name: "Workspace",
        slug: "workspace",
        created_at: event.timestamp.toISOString(),
      },
    },
  ]);
});

test("normal activity links organization groups without sending empty group profiles", () => {
  const r = recorder();
  const analytics = createAnalytics(r.client);
  analytics.track([event, { ...event, organizationId: "other-org" }]);
  expect(r.organizations).toEqual([]);
  expect(r.captured.map((event) => event.groups)).toEqual([
    { organization: "org" },
    { organization: "other-org" },
  ]);
});

test("tracking returns before message enrichment finishes, and shutdown can drain it", async () => {
  const r = recorder();
  const resolved = Promise.withResolvers<AnalyticsEvent>();
  const analytics = createAnalytics(r.client, () => resolved.promise);
  expect(analytics.track([fact])).toBeUndefined();
  expect(r.captured).toEqual([]);
  resolved.resolve(event);
  await analytics.drain();
  expect(r.captured).toHaveLength(1);
});

test("drain waits for enrichment added while earlier messages are pending", async () => {
  const r = recorder();
  const first = Promise.withResolvers<AnalyticsEvent>();
  const second = Promise.withResolvers<AnalyticsEvent>();
  const analytics = createAnalytics(r.client, ({ id }) =>
    id === fact.id ? first.promise : second.promise,
  );
  analytics.track([fact]);
  const drained = analytics.drain().then(() => r.captured.length);
  analytics.track([{ ...fact, id: "message-2" }]);
  first.resolve(event);
  await new Promise<void>((resolve) => setImmediate(resolve));
  second.resolve({ ...event, id: "agent-2" });
  expect(await drained).toBe(2);
});

test("disabled analytics does no enrichment; enqueue and enrichment failures do not escape", async () => {
  let reads = 0;
  const disabled = createAnalytics(undefined, async () => {
    reads++;
    return event;
  });
  disabled.track([fact, event]);
  await disabled.drain();
  expect(reads).toBe(0);
  const r = recorder();
  const failed = createAnalytics(
    {
      ...r.client,
      capture: () => {
        throw new Error("private");
      },
    },
    async () => {
      throw new Error("private");
    },
  );
  const warnings = spyOn(console, "warn").mockImplementation(() => {});
  try {
    expect(() => failed.track([event, fact])).not.toThrow();
    await failed.drain();
    expect(r.captured).toEqual([]);
    expect(warnings.mock.calls).toEqual([
      ["PostHog analytics enqueue failed"],
      ["PostHog message analytics enrichment failed"],
    ]);
  } finally {
    warnings.mockRestore();
  }
});

test("identity cache stays bounded and falls back for identities created before tracking", () => {
  const r = recorder();
  const analytics = createAnalytics(r.client);
  for (let index = 0; index < 10_001; index++) analytics.identifyUser({ id: `user-${index}` });
  analytics.identifyUser({ id: "user-10000" });
  expect(r.users).toHaveLength(10_001);
  analytics.identifyUser({ id: "user-10000", name: "Updated" });
  analytics.identifyUser({ id: "user-1" });
  expect(r.users.at(-1)?.properties).toEqual({ name: "Updated" });
  analytics.identifyUser({ id: "user-0" });
  expect(r.users).toHaveLength(10_003);
  analytics.track([event]);
  expect(r.users.at(-1)?.distinctId).toBe("owner");
  expect(r.organizations).toEqual([]);
});
