import { compareSidebarOrder } from "@substrate/contracts/messaging/sidebar";
import { realtimeKeys } from "@substrate/contracts/realtime";

import { commit } from "../../../core/effects";
import { RepositoryContext } from "../../../core/repository-context";
import { AccessDeniedError, ConflictError, ValidationError } from "../../../errors";
import { ownedAgent } from "../../../testing/agent-work/agents";
import { setupDatabase } from "../../../testing/database/database";
import { connectOrganizations } from "../../../testing/messaging";
import { recordFixtures } from "../../../testing/records";
import { rejection } from "../../../testing/rejection";
import { ensureDiscussion } from "../discussions";
import { messagingParticipants } from "../schema";
import { createMessagingService } from "../service";
import { createSharingService } from "../sharing/service";
import { messagingSidebarSections } from "./sidebar.schema";
import { expect, test } from "bun:test";

const f = setupDatabase();

const placement = async (
  service: ReturnType<typeof createMessagingService>,
  conversationId: string,
) => (await service.listConversations()).find((row) => row.id === conversationId)?.sidebarSectionId;

test("host and partner file one shared channel into their own sections, and neither sees the other's", async () => {
  await f.verifyEmails();
  const host = f.messaging("alice");
  const partner = f.messaging("outsider", f.orgB);
  const channel = await host.createConversation({ kind: "channel", name: "Launch" });
  await connectOrganizations(f.db, f.orgA, f.orgB);
  await createSharingService(f.db, {
    userId: "alice",
    organizationId: f.orgA,
  }).shareWithOrganization(channel.id, f.orgB);
  await host.addMembers(channel.id, ["outside@example.com"]);

  const hostSection = await host.createSidebarSection({ name: "Acquisitions" });
  const partnerSection = await partner.createSidebarSection({
    name: "Clients",
    conversationId: channel.id,
  });
  await host.moveToSidebarSection(channel.id, hostSection.id);

  expect(await placement(host, channel.id)).toBe(hostSection.id);
  expect(await placement(partner, channel.id)).toBe(partnerSection.id);
  expect(await host.listSidebarSections()).toEqual([hostSection]);
  expect(await partner.listSidebarSections()).toEqual([partnerSection]);
  // Neither side can file into, rename or delete the other's section.
  for (const [service, section] of [
    [partner, hostSection],
    [host, partnerSection],
  ] as const) {
    expect(await rejection(service.moveToSidebarSection(channel.id, section.id))).toBeInstanceOf(
      AccessDeniedError,
    );
    expect(await rejection(service.renameSidebarSection(section.id, "Mine"))).toBeInstanceOf(
      AccessDeniedError,
    );
    expect(await rejection(service.deleteSidebarSection(section.id))).toBeInstanceOf(
      AccessDeniedError,
    );
  }
});

test("only a person who joined a sidebar conversation can file it, and agents have no sections", async () => {
  await f.verifyEmails();
  const alice = f.messaging("alice");
  const bob = f.messaging("bob");
  const channel = await alice.createConversation({
    kind: "channel",
    name: "Open",
    private: false,
  });
  const section = await bob.createSidebarSection({ name: "Team" });
  // Bob sees the public channel but has not joined it.
  expect(await rejection(bob.moveToSidebarSection(channel.id, section.id))).toBeInstanceOf(
    AccessDeniedError,
  );
  await bob.joinConversation(channel.id);
  await bob.moveToSidebarSection(channel.id, section.id);
  expect(await placement(bob, channel.id)).toBe(section.id);
  // Alice's own placement is unaffected by Bob's.
  expect(await placement(alice, channel.id)).toBeNull();

  const ctx = new RepositoryContext(f.db, { organizationId: f.orgA, actorEntityId: f.alice });
  const discussion = await ensureDiscussion(ctx, (await recordFixtures.task(ctx)).entityId);
  await alice.sendMessage(discussion, "comment");
  const own = await alice.createSidebarSection({ name: "Work" });
  expect(await rejection(alice.moveToSidebarSection(discussion, own.id))).toBeInstanceOf(
    AccessDeniedError,
  );

  const agent = await ownedAgent(f);
  await alice.addAgent(channel.id, agent.agentId);
  const asAgent = createMessagingService(f.db, {
    userId: "alice",
    organizationId: f.orgA,
    actorEntityId: agent.actorId,
  });
  expect(await rejection(asAgent.createSidebarSection({ name: "Agent" }))).toBeInstanceOf(
    AccessDeniedError,
  );
  expect(await rejection(asAgent.listSidebarSections())).toBeInstanceOf(AccessDeniedError);
});

test("deleting a section sends its conversations back to the built-in sections", async () => {
  await f.verifyEmails();
  const alice = f.messaging("alice");
  const channel = await alice.createConversation({ kind: "channel", name: "Ops" });
  const dm = await alice.createConversation({ kind: "dm", emails: ["bob@example.com"] });
  const section = await alice.createSidebarSection({ name: "Focus", conversationId: channel.id });
  await alice.moveToSidebarSection(dm.id, section.id);
  await alice.deleteSidebarSection(section.id);
  expect(await placement(alice, channel.id)).toBeNull();
  expect(await placement(alice, dm.id)).toBeNull();
  expect(await alice.listSidebarSections()).toEqual([]);
});

test("section names are unique per person regardless of case, and bounded", async () => {
  await f.verifyEmails();
  const alice = f.messaging("alice");
  await alice.createSidebarSection({ name: "Clients" });
  expect(await rejection(alice.createSidebarSection({ name: " clients " }))).toBeInstanceOf(
    ConflictError,
  );
  // Another person may use the same name.
  await f.messaging("bob").createSidebarSection({ name: "Clients" });
  for (const name of ["   ", "x".repeat(81)])
    expect(await rejection(alice.createSidebarSection({ name }))).toBeInstanceOf(ValidationError);
  const other = await alice.createSidebarSection({ name: "Vendors" });
  expect(await rejection(alice.renameSidebarSection(other.id, "CLIENTS"))).toBeInstanceOf(
    ConflictError,
  );
});

test("reordering needs every section exactly once and keeps the new order", async () => {
  await f.verifyEmails();
  const alice = f.messaging("alice");
  const a = await alice.createSidebarSection({ name: "A" });
  const b = await alice.createSidebarSection({ name: "B" });
  const c = await alice.createSidebarSection({ name: "C" });
  for (const ids of [
    [a.id, b.id],
    [a.id, a.id, b.id],
    [a.id, b.id, c.id, crypto.randomUUID()],
  ])
    expect(await rejection(alice.reorderSidebarSections(ids))).toBeInstanceOf(ValidationError);
  await alice.reorderSidebarSections([c.id, a.id, b.id]);
  expect((await alice.listSidebarSections()).map((section) => section.name)).toEqual([
    "C",
    "A",
    "B",
  ]);
  // A new section goes last.
  await alice.createSidebarSection({ name: "D" });
  expect((await alice.listSidebarSections()).at(-1)?.name).toBe("D");
});

/** The person's conversations in one section, in their sidebar order. */
const sectionOrder = async (
  service: ReturnType<typeof createMessagingService>,
  sectionId: string | null,
) =>
  (await service.listConversations())
    .filter((row) => row.joined && row.sidebarSectionId === sectionId)
    .sort(compareSidebarOrder)
    .map((row) => row.name);

/** Each participant row's sort key, to count the rows a move writes. */
const sortKeys = async () =>
  new Map(
    (
      await f.db
        .select({
          conversationId: messagingParticipants.conversationId,
          actorEntityId: messagingParticipants.actorEntityId,
          key: messagingParticipants.sidebarSortKey,
        })
        .from(messagingParticipants)
    ).map((row) => [`${row.conversationId}:${row.actorEntityId}`, row.key]),
  );

const changedRows = (before: Map<string, string | null>, after: Map<string, string | null>) =>
  [...after].filter(([id, key]) => before.get(id) !== key).length;

test("a person orders conversations in a section, and each later move writes one row", async () => {
  await f.verifyEmails();
  const alice = f.messaging("alice");
  const section = await alice.createSidebarSection({ name: "Focus" });
  const ids: string[] = [];
  for (const name of ["A", "B", "C", "D"]) {
    const channel = await alice.createConversation({ kind: "channel", name });
    await alice.moveToSidebarSection(channel.id, section.id);
    ids.push(channel.id);
  }
  // SAFETY: the loop above pushed exactly four IDs.
  const [a, b, c, d] = ids as [string, string, string, string];
  await alice.placeInSidebar(d, section.id, null);
  expect(await sectionOrder(alice, section.id)).toEqual(["D", "A", "B", "C"]);
  // A move gives keys to the unordered rows above its place, so this one writes two rows.
  await alice.placeInSidebar(c, section.id, a);
  expect(await sectionOrder(alice, section.id)).toEqual(["D", "A", "C", "B"]);
  // Between two ordered rows, a move writes only the moved row.
  const before = await sortKeys();
  await alice.placeInSidebar(b, section.id, d);
  expect(changedRows(before, await sortKeys())).toBe(1);
  expect(await sectionOrder(alice, section.id)).toEqual(["D", "B", "A", "C"]);

  // Moving to another section clears the place: it goes to the end there, and back here too.
  await alice.moveToSidebarSection(b, null);
  await alice.moveToSidebarSection(b, section.id);
  expect(await sectionOrder(alice, section.id)).toEqual(["D", "A", "C", "B"]);
  // Filing into the same section again keeps the place.
  await alice.moveToSidebarSection(d, section.id);
  expect((await sectionOrder(alice, section.id))[0]).toBe("D");
});

test("a person orders the built-in sections, and a drop can file into a section at a place", async () => {
  await f.verifyEmails();
  const alice = f.messaging("alice");
  const bob = f.messaging("bob");
  const ops = await alice.createConversation({ kind: "channel", name: "Ops", private: false });
  const sales = await alice.createConversation({ kind: "channel", name: "Sales", private: false });
  await bob.joinConversation(ops.id);
  await bob.joinConversation(sales.id);
  await alice.placeInSidebar(sales.id, null, null);
  expect(await sectionOrder(alice, null)).toEqual(["Sales", "Ops"]);
  // Bob's order is his own.
  expect(await sectionOrder(bob, null)).toEqual(["Ops", "Sales"]);

  const section = await alice.createSidebarSection({ name: "Focus", conversationId: ops.id });
  await alice.placeInSidebar(sales.id, section.id, null);
  expect(await sectionOrder(alice, section.id)).toEqual(["Sales", "Ops"]);
  expect(await sectionOrder(alice, null)).toEqual([]);
  // Deleting the section sends both back unordered, by creation time.
  await alice.deleteSidebarSection(section.id);
  expect(await sectionOrder(alice, null)).toEqual(["Ops", "Sales"]);
});

test("a person places only conversations they joined, in their own sections, after a row there", async () => {
  await f.verifyEmails();
  const alice = f.messaging("alice");
  const bob = f.messaging("bob");
  const open = await alice.createConversation({ kind: "channel", name: "Open", private: false });
  const other = await alice.createConversation({ kind: "channel", name: "Other" });
  const bobSection = await bob.createSidebarSection({ name: "Mine" });
  expect(await rejection(bob.placeInSidebar(open.id, null, null))).toBeInstanceOf(
    AccessDeniedError,
  );
  expect(await rejection(alice.placeInSidebar(open.id, bobSection.id, null))).toBeInstanceOf(
    AccessDeniedError,
  );
  const section = await alice.createSidebarSection({ name: "Focus" });
  // The row to follow is in the built-in sections, not in Focus.
  expect(await rejection(alice.placeInSidebar(open.id, section.id, other.id))).toBeInstanceOf(
    ValidationError,
  );
  expect(await sectionOrder(alice, section.id)).toEqual([]);
});

test("a sidebar change refreshes only the person's own devices", async () => {
  await f.verifyEmails();
  const { hints } = await commit(f.db, (tx) =>
    createMessagingService(tx, { userId: "alice", organizationId: f.orgA }).createSidebarSection({
      name: "Mine",
    }),
  );
  // The sidebar scope refreshes only the person's list and sections.
  expect(hints).toEqual([
    { audience: realtimeKeys.actor(f.orgA, f.alice), domain: "messaging", scope: "sidebar" },
  ]);
  expect(await f.db.select().from(messagingSidebarSections)).toHaveLength(1);
});
