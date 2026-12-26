import type { AnalyticsEffect } from "@substrate/database";

import { createCommittedPublisher } from "./committed";
import { withSecurityContext } from "./security/events";
import { expect, test } from "bun:test";

test("field availability audits reach the security log independently of realtime delivery", async () => {
  const lines: string[] = [];
  const publish = createCommittedPublisher({
    publish: async () => {},
    sharingMail: { trigger: () => {} },
    wakes: { trigger: () => {} },
    threadDecisions: { wake: () => {} },
    push: { trigger: () => {}, queueAgentWork: () => {} },
    routines: { wake: () => {} },
    analytics: { track: () => {} },
  });
  await withSecurityContext(
    { requestId: "request", method: "POST" },
    () =>
      publish({
        result: { fieldId: "private-field", projectEntityId: "private-project" },
        hints: [],
        schemaAudits: [
          {
            action: "retire",
            organizationId: "org",
            actorEntityId: "actor",
            objectKey: "task",
            revision: 3,
          },
        ],
      }),
    (line) => lines.push(line),
  );
  expect(lines).toHaveLength(1);
  expect(JSON.parse(lines[0]!)).toMatchObject({
    event: "schema.field_availability",
    operation: "retire",
    outcome: "success",
    organizationId: "org",
    actorEntityId: "actor",
    objectKey: "task",
    revision: 3,
  });
  expect(lines[0]).not.toContain("private-");
});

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
    wakes: { trigger: () => {} },
    threadDecisions: { wake: () => {} },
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

test("agent-work hints queue agent pushes for their users, but turn progress does not", async () => {
  const queued: string[][] = [];
  const publish = createCommittedPublisher({
    publish: async () => {},
    sharingMail: { trigger: () => {} },
    wakes: { trigger: () => {} },
    threadDecisions: { wake: () => {} },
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

test("committed wake effects notify their workers only when requested", async () => {
  let wakes = 0;
  let decisions = 0;
  const publish = createCommittedPublisher({
    publish: async () => {},
    sharingMail: { trigger: () => {} },
    wakes: { trigger: () => wakes++ },
    threadDecisions: { wake: () => decisions++ },
    push: { trigger: () => {}, queueAgentWork: () => {} },
    routines: { wake: () => {} },
    analytics: { track: () => {} },
  });
  await publish({ result: null, hints: [] });
  expect([wakes, decisions]).toEqual([0, 0]);
  await publish({ result: null, hints: [], wakes: true });
  expect([wakes, decisions]).toEqual([1, 0]);
  await publish({ result: null, hints: [], attentionDue: true });
  expect([wakes, decisions]).toEqual([1, 1]);
});
