import { needsYouItems } from "@substrate/contracts/agent-work";

import { attentionScenario, orgC } from "../../testing/agent-work/attention";
import { setupDatabase } from "../../testing/database/database";
import { queryNeedsYou } from "../agent-work/status/needs-you";
import { statusViews } from "../agent-work/status/status";
import { accountAttentionKeys } from "./summary";
import { expect, test } from "bun:test";

const f = setupDatabase();

/** The keys of the rows Focus shows in a workspace: the Needs you list and the Focus list. */
async function shownKeys(userId: string, organizationId: string) {
  const { requests, turns, items, agents } = needsYouItems(
    await queryNeedsYou(f.db, { userId, organizationId }),
    await statusViews(f.db, { userId, organizationId }),
  );
  const focus = await (await f.forSession(userId, organizationId)).focus.list();
  return [
    ...requests.map((request) => `request:${request.id}`),
    ...turns.map((turn) => `turn:${turn.id}`),
    ...items.map((item) => `item:${item.id}`),
    ...agents.map((agent) => `agent:${agent.userAgentId}`),
    ...focus.updates.map((item) => item.groupKey),
    ...focus.work.map((row) => `entity:${row.entityId}`),
    ...focus.routines.map((routine) => `routine:${routine.id}`),
    ...focus.accessRequests.map((request) => `access:${request.id}`),
    ...focus.invitations.map((row) =>
      row.kind === "sharing" ? `sharing:${row.id}` : `invitation:${row.id}`,
    ),
  ];
}

test("Focus lists exactly the rows that attention counts", async () => {
  await attentionScenario(f);
  const counted = await accountAttentionKeys(f.db, "alice");
  const account = counted.filter((row) => row.organizationId === null).map((row) => row.key);
  expect(account).toEqual(["invitation:alice-to-e"]);
  for (const organizationId of [f.orgA, f.orgB, orgC]) {
    const shown = await shownKeys("alice", organizationId);
    // Each row is one key, and the workspace's rows are its counted keys plus the account's.
    expect(new Set(shown).size).toBe(shown.length);
    expect(shown.toSorted()).toEqual(
      [
        ...counted.filter((row) => row.organizationId === organizationId).map((row) => row.key),
        ...account,
      ].toSorted(),
    );
  }
  // Workspace A has a row of every kind.
  const kinds = new Set(
    (await shownKeys("alice", f.orgA)).map((key) => key.slice(0, key.indexOf(":"))),
  );
  expect([...kinds].toSorted((a, b) => a.localeCompare(b))).toEqual([
    "agent",
    "entity",
    "invitation",
    "item",
    "request",
    "routine",
    "sharing",
    "thread",
    "turn",
  ]);
});
