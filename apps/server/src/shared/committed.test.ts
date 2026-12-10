import type { RealtimeHint } from "@substrate/contracts/realtime";
import type { AnalyticsEffect } from "@substrate/database";

import { createCommittedPublisher } from "./committed";
import { expect, test } from "bun:test";

test("committed effects enqueue analytics without waiting for realtime delivery", async () => {
  const realtime = Promise.withResolvers<void>();
  const tracked: AnalyticsEffect[][] = [];
  const event: AnalyticsEffect = {
    event: "agent_created",
    id: "agent",
    timestamp: new Date(),
    userId: "owner",
    organizationId: "org",
    properties: { agent_id: "agent", enabled: true },
  };
  const publish = createCommittedPublisher({
    publish: () => realtime.promise,
    sharingMail: { trigger: () => {} },
    push: { trigger: () => {}, queueAgentWork: () => {} },
    routines: { wake: () => {} },
    analytics: {
      track: (events) => {
        tracked.push(events);
      },
    },
  });
  const published = publish({ result: "saved", hints: [], analytics: [event] });
  expect(tracked).toEqual([[event]]);
  realtime.resolve();
  expect(await published).toBe("saved");
});

test("committed publishing preserves the result and only triggers requested mail, push and routines", async () => {
  const published: RealtimeHint[][] = [];
  let triggers = 0;
  let pushes = 0;
  let routineWakes = 0;
  const publish = createCommittedPublisher({
    publish: async (hints) => {
      published.push(hints);
    },
    sharingMail: {
      trigger: () => {
        triggers++;
      },
    },
    push: {
      queueAgentWork: () => {},
      trigger: () => {
        pushes++;
      },
    },
    routines: {
      wake: () => {
        routineWakes++;
      },
    },
    analytics: { track: () => {} },
  });
  const hints: RealtimeHint[] = [{ audience: ["user", "owner"], domain: "access" }];
  expect(await publish({ result: "saved", hints })).toBe("saved");
  expect(published).toEqual([hints]);
  expect(triggers).toBe(0);
  expect(await publish({ result: null, hints: [], mail: ["sharing"] })).toBeNull();
  expect(published).toEqual([hints, []]);
  expect(triggers).toBe(1);
  expect(pushes).toBe(0);
  await publish({ result: null, hints: [], push: true });
  expect(pushes).toBe(1);
  expect(routineWakes).toBe(0);
  await publish({ result: null, hints: [], routines: true });
  expect(routineWakes).toBe(1);
});

test("agent-work hints queue agent pushes for their users, but turn progress does not", async () => {
  const queued: string[][] = [];
  const publish = createCommittedPublisher({
    publish: async () => {},
    sharingMail: { trigger: () => {} },
    push: { trigger: () => {}, queueAgentWork: (userIds) => queued.push(userIds) },
    routines: { wake: () => {} },
    analytics: { track: () => {} },
  });
  await publish({
    result: null,
    hints: [
      { audience: ["user", "alice"], domain: "agent-work" },
      { audience: ["user", "alice"], domain: "agent-work", scope: "activity" },
      { audience: ["user", "bob"], domain: "agent-work", scope: "activity" },
      { audience: ["user", "carol"], domain: "notifications" },
      { audience: ["organization", "org"], domain: "agent-work" },
    ],
  });
  expect(queued).toEqual([["alice"]]);
  await publish({
    result: null,
    hints: [{ audience: ["user", "bob"], domain: "agent-work", scope: "activity" }],
  });
  expect(queued).toEqual([["alice"]]);
});
