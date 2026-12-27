import { queryKeys } from "../keys";
import { domainTargets, invalidateTargets } from "../targets";
import { testQueryClient } from "../test-support";
import { expect, test } from "bun:test";

test("task changes refresh derived follow-ups without touching another workspace", async () => {
  const client = testQueryClient();
  const followUps = [...queryKeys.contactRecords("workspace"), "follow-ups", "company"];
  const foreign = [...queryKeys.contactRecords("other"), "follow-ups", "company"];
  client.setQueryData(followUps, { nextAction: { dueDate: "2026-11-13" } });
  client.setQueryData(foreign, { nextAction: null });
  await invalidateTargets(
    client,
    domainTargets("tasks", "workspace", undefined, undefined, {
      projectId: "project",
      taskIds: ["task"],
    }),
  );
  expect(client.getQueryState(followUps)?.isInvalidated).toBe(true);
  expect(client.getQueryState(foreign)?.isInvalidated).toBe(false);
});
