import type { WorkspaceApiRequest } from "@substrate/contracts/agent-tools/mcp";
import type { ServerToolName } from "@substrate/contracts/agent-tools/tools";
import { staleProposalError } from "@substrate/contracts/agent-work";

import { AccessDeniedError, ValidationError } from "../../../errors";
import { agentRequests, entities, entityGrants, member } from "../../../schema";
import { agentWorkFixture, ownerAgentWork } from "../../../testing/agent-work";
import { setupDatabase } from "../../../testing/database";
import { rejection } from "../../../testing/rejection";
import { dmTurn } from "../../../testing/turns";
import { expect, test } from "bun:test";
import { and, eq } from "drizzle-orm";

const f = setupDatabase();

async function proposals() {
  const fixture = await agentWorkFixture(f);
  const turn = dmTurn(fixture.dm.id);
  const propose = (tool: ServerToolName, input: WorkspaceApiRequest["input"]) =>
    fixture.propose(tool, { requestId: crypto.randomUUID(), ...input }, turn);
  const work = await ownerAgentWork(f.db, fixture.owner);
  const approve = async (tool: ServerToolName, input: WorkspaceApiRequest["input"]) =>
    (await work.approveProposal(await propose(tool, input))).result.outcome;
  return { ...fixture, propose, approve, work };
}

const deletedAt = async (entityId: string) =>
  (
    await f.db
      .select({ deletedAt: entities.deletedAt })
      .from(entities)
      .where(eq(entities.entityId, entityId))
  )[0]!.deletedAt;

async function interactions() {
  const ada = await f.forActor(f.alice).contacts.create({ displayName: "Ada Park" });
  return (actor: string, summary: string) =>
    f.forActor(actor).contactInteractions.createInteraction({
      participants: [ada.entityId],
      kind: "call",
      occurredAt: new Date("2026-11-12T10:00:00Z"),
      summary,
    });
}

test("an interaction is deleted only when the owner could delete it", async () => {
  const { approve, propose } = await proposals();
  const interaction = await interactions();
  const own = await interaction(f.alice, "Mine");
  const bobs = await interaction(f.bob, "Bob's");
  expect(await approve("delete_record", { recordId: own.entityId })).toMatchObject({
    status: "executed",
    receipt: {
      kind: "record",
      entityType: "contact_interaction",
      entityId: own.entityId,
      deleted: true,
    },
  });
  expect(await deletedAt(own.entityId)).not.toBeNull();
  await f.db.update(member).set({ role: "member" }).where(eq(member.userId, "alice"));
  expect(await rejection(propose("delete_record", { recordId: bobs.entityId }))).toBeInstanceOf(
    AccessDeniedError,
  );
  expect(await deletedAt(bobs.entityId)).toBeNull();
});

test("a proposed deletion of a record type delete_record does not cover names the types it does", async () => {
  const { propose } = await proposals();
  const ada = await f.forActor(f.alice).contacts.create({ displayName: "Ada Park" });
  const error = await rejection(propose("delete_record", { recordId: ada.entityId }));
  expect(error).toBeInstanceOf(ValidationError);
  expect(error.message).toBe(
    "delete_record does not work for a contact. It works for task, project, contact_interaction, file, file_folder.",
  );
  expect(await f.db.select().from(agentRequests)).toEqual([]);
  expect(await deletedAt(ada.entityId)).toBeNull();
});

test("sharing a deal runs only in a live turn and never waits for approval", async () => {
  const { propose } = await proposals();
  const alice = f.forActor(f.alice);
  const buyer = await alice.contacts.create({ displayName: "Buyer" });
  const [stage] = await alice.crm.ensurePipeline();
  const northwind = await alice.crm.createDeal({
    title: "Northwind renewal",
    contactEntityIds: [buyer.entityId],
    stageId: stage!.id,
  });
  const error = await rejection(
    propose("share_record", { recordId: northwind.entityId, actorId: f.bob, level: "view" }),
  );
  expect(error).toBeInstanceOf(ValidationError);
  expect(error.message).toBe("This tool cannot wait for approval.");
  expect(await f.db.select().from(agentRequests)).toEqual([]);
  const grants = await f.db
    .select()
    .from(entityGrants)
    .where(
      and(eq(entityGrants.entityId, northwind.entityId), eq(entityGrants.actorEntityId, f.bob)),
    );
  expect(grants).toEqual([]);
});

test("an approval fails when the record changed after it was proposed", async () => {
  const { propose, work } = await proposals();
  const interaction = await interactions();
  const call = await interaction(f.alice, "Intro call");
  const proposalId = await propose("delete_record", { recordId: call.entityId });
  await f.forActor(f.alice).contactInteractions.updateInteraction(call.entityId, {
    summary: "Corrected",
  });
  expect((await work.approveProposal(proposalId)).result.outcome).toEqual({
    status: "failed",
    error: staleProposalError,
  });
  expect(await deletedAt(call.entityId)).toBeNull();
});
