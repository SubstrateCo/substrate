import { attentionScenario, orgC } from "../../testing/agent-work/attention";
import { setupDatabase } from "../../testing/database/database";
import { accountAttention } from "./summary";
import { expect, test } from "bun:test";

const f = setupDatabase();

test("each workspace counts under its own actor, access, apps and agent work", async () => {
  await attentionScenario(f);
  // A: 2 open requests + the retired agent's request + the newest 100 turns + Ops, whose turn
  // is not listed + the item outside a listed turn + 1 direct message + the assigned, overdue
  // task + the overdue deal + the routine awaiting approval + the sharing request.
  // B: 1 turn; its channel message is not for Alice. C: nothing. D: Alice's actor is disabled.
  // The account adds the invitation to E.
  const expected = {
    count: 112,
    organizations: [
      { organizationId: f.orgA, count: 110 },
      { organizationId: f.orgB, count: 1 },
      { organizationId: orgC, count: 0 },
    ],
    timeZone: null,
  };
  const summary = await accountAttention(f.db, "alice");
  expect({
    ...summary,
    organizations: summary.organizations.toSorted((a, b) =>
      a.organizationId.localeCompare(b.organizationId),
    ),
  }).toEqual(expected);
  // Bob's own request and turn only.
  expect(await accountAttention(f.db, "bob")).toEqual({
    count: 2,
    organizations: [{ organizationId: f.orgA, count: 2 }],
    timeZone: null,
  });
});
