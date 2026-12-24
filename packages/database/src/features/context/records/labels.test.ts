import { workspaceContacts } from "../../../core/contacts/workspace";
import { entityLinks } from "../../../core/links/schema";
import { setupDatabase } from "../../../testing/database/database";
import { beforeEach, expect, test } from "bun:test";
import { and, eq } from "drizzle-orm";

const f = setupDatabase();
beforeEach(async () => {
  await f.verifyEmails();
});

async function identifier(organizationId: string, contactEntityId: string, value: string) {
  const { contactIdentifiers } = workspaceContacts(organizationId);
  const [row] = await f.db
    .insert(contactIdentifiers)
    .values({ organizationId, contactEntityId, type: "email", value })
    .returning({ id: contactIdentifiers.id });
  return row!.id;
}

async function linkBetween(sourceEntityId: string, targetEntityId: string) {
  const [row] = await f.db
    .select({ id: entityLinks.id })
    .from(entityLinks)
    .where(
      and(
        eq(entityLinks.sourceEntityId, sourceEntityId),
        eq(entityLinks.targetEntityId, targetEntityId),
      ),
    );
  return row!.id;
}

test("labels name each kind of record the reader can open, with its project or conversation", async () => {
  const bob = f.forActor(f.bob);
  const project = await bob.projects.create({ name: "Launch" });
  const first = await bob.tasks.create({ projectEntityId: project.entityId, title: "Draft" });
  const second = await bob.tasks.create({ projectEntityId: project.entityId, title: "Review" });
  await bob.tasks.addLink(first.entityId, "blocks", second.entityId);
  const link = await linkBetween(first.entityId, second.entityId);
  const messaging = f.messaging("bob");
  const channel = await messaging.createConversation({ kind: "channel", name: "general" });
  const message = await messaging.sendMessage(channel.id, "Ship it on Friday");
  const contact = await bob.contacts.create({ displayName: "Ada Park" });
  const email = await identifier(f.orgA, contact.entityId, "ada@example.com");

  const ids = [
    project.entityId,
    first.entityId,
    link,
    channel.id,
    message.id,
    f.alice,
    contact.entityId,
    email,
  ];
  const items = await (await f.forSession("bob")).context.recordLabels(ids);
  expect(items).toEqual([
    {
      id: project.entityId,
      type: "project",
      title: "Launch",
      location: null,
      conversationId: null,
    },
    {
      id: first.entityId,
      type: "task",
      title: "Draft",
      location: project.entityId,
      conversationId: null,
    },
    {
      id: link,
      type: "task_link",
      title: "Draft blocks Review",
      location: project.entityId,
      conversationId: null,
    },
    {
      id: channel.id,
      type: "conversation",
      title: "general",
      location: null,
      conversationId: channel.id,
    },
    {
      id: message.id,
      type: "message",
      title: "Ship it on Friday",
      location: null,
      conversationId: channel.id,
    },
    { id: f.alice, type: "actor", title: "Alice", location: null, conversationId: null },
    {
      id: contact.entityId,
      type: "contact",
      title: "Ada Park",
      location: null,
      conversationId: null,
    },
    {
      id: email,
      type: "contact_detail",
      title: "ada@example.com",
      location: null,
      conversationId: null,
    },
  ]);
});

test("hidden records, other organizations' records and unknown IDs are left out", async () => {
  const alice = f.forActor(f.alice);
  const secret = await alice.projects.create({ name: "Secret plan" });
  const hiddenTask = await alice.tasks.create({
    projectEntityId: secret.entityId,
    title: "Hidden",
  });
  const bob = f.forActor(f.bob);
  const own = await bob.projects.create({ name: "Mine" });
  const ownTask = await bob.tasks.create({ projectEntityId: own.entityId, title: "Visible" });
  await bob.projects.share(own.entityId, f.alice, "view");
  await alice.tasks.addLink(hiddenTask.entityId, "blocks", ownTask.entityId);
  const halfHidden = await linkBetween(hiddenTask.entityId, ownTask.entityId);
  const privateChannel = await f
    .messaging("alice")
    .createConversation({ kind: "channel", name: "secret-room", private: true });
  const privateMessage = await f.messaging("alice").sendMessage(privateChannel.id, "Secret body");

  const outside = f.forActor(f.outsider, f.orgB);
  const otherProject = await outside.projects.create({ name: "Other org" });
  const otherContact = await outside.contacts.create({ displayName: "Outside contact" });
  const otherEmail = await identifier(f.orgB, otherContact.entityId, "outside@example.com");

  const ids = [
    secret.entityId,
    hiddenTask.entityId,
    halfHidden,
    privateChannel.id,
    privateMessage.id,
    otherProject.entityId,
    otherContact.entityId,
    otherEmail,
    f.outsider,
    crypto.randomUUID(),
  ];
  const items = await (await f.forSession("bob")).context.recordLabels(ids);
  expect(items).toEqual([]);
  const aliceItems = await (await f.forSession("alice")).context.recordLabels(ids);
  expect(aliceItems.map((item) => item.id)).toEqual([
    secret.entityId,
    hiddenTask.entityId,
    halfHidden,
    privateChannel.id,
    privateMessage.id,
  ]);
});
