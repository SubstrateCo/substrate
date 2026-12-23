import { contextEntityTypes } from "@substrate/contracts/context/input";
import { realtimeKeys } from "@substrate/contracts/realtime";
import {
  attachmentTypes,
  containerSharing,
  discussionTypes,
  recordTypes,
} from "@substrate/contracts/records";
import { createTable, mutateRows } from "@substrate/contracts/tables/input";

import { organizationApps } from "./core/apps/schema";
import { commit } from "./core/effects";
import { requireUnarchived, setArchived } from "./core/entities/archive";
import { entities } from "./core/entities/schema";
import { linkRepository } from "./core/links/repository";
import { entityGrants } from "./core/permissions/schema";
import { RepositoryContext } from "./core/repository-context";
import { storedFiles } from "./core/storage/schema";
import { AccessDeniedError, ValidationError } from "./errors";
import { entityActivity } from "./features/activity/schema";
import { messageWorkLinks } from "./features/context/message-references/message-metadata";
import { recordAdapter } from "./features/context/records/adapters";
import { recordLabels } from "./features/context/records/labels";
import { related } from "./features/context/records/related";
import { messageEntityReferences } from "./features/context/schema";
import { contextSearch } from "./features/context/search";
import { attachReference, detachReference } from "./features/context/service";
import { createAttachmentRepository } from "./features/files/repository";
import { ensureDiscussion } from "./features/messaging/discussions";
import { notifications } from "./features/notifications/schema";
import { createFeedService } from "./features/notifications/service";
import { tablesRepository } from "./features/tables/repository";
import { setupDatabase } from "./testing/database/database";
import { createAcceptedMessagingService } from "./testing/messaging";
import {
  assignResponsible,
  recordFixtures,
  type CreatedType,
  type ResponsibleType,
} from "./testing/records";
import { rejection } from "./testing/rejection";
import { expect, test } from "bun:test";
import { and, eq } from "drizzle-orm";

const f = setupDatabase();
const context = (turnId?: string) =>
  new RepositoryContext(f.db, {
    organizationId: f.orgA,
    actorEntityId: f.alice,
    userId: "alice",
    ...(turnId && { turnId }),
  });
const header = async (entityId: string) =>
  (await f.db.select().from(entities).where(eq(entities.entityId, entityId)))[0]!;

// SAFETY: recordFixtures has exactly one key for each created type.
const createdTypes = Object.keys(recordFixtures) as CreatedType[];
// Calendar sync writes events from the provider, outside any tool call.
const synced = new Set<CreatedType>(["calendar_event"]);

for (const type of createdTypes) {
  test(`a ${type} keeps its title, creator and origin turn on its entity`, async () => {
    const turnId = crypto.randomUUID();
    const made = await recordFixtures[type](context(turnId));
    expect(await header(made.entityId)).toMatchObject({
      entityType: type,
      title: made.title,
      createdByActorEntityId: f.alice,
      originTurnId: synced.has(type) ? null : turnId,
    });
    if (!contextEntityTypes.some((target) => target === type)) return;
    const labels = await recordLabels(context(), { userId: "alice", organizationId: f.orgA }, [
      made.entityId,
    ]);
    expect(labels).toMatchObject([{ id: made.entityId, type, title: made.title }]);
  });

  // One record made outside a turn: reading its history changes nothing the header change sees.
  test(`creating a ${type} records a created event by its creator, and a header change hints only its entity audience`, async () => {
    const { entityId } = await recordFixtures[type](context());

    // Creating it records a created event by its creator.
    const events = await f.db
      .select({ action: entityActivity.action, actor: entityActivity.actorEntityId })
      .from(entityActivity)
      .where(eq(entityActivity.entityId, entityId));
    expect(events.filter((event) => event.action === "created")).toEqual([
      { action: "created", actor: f.alice },
    ]);

    // A header change hints only its entity audience.
    const { hints } = await commit(f.db, async (tx) => {
      const ctx = new RepositoryContext(tx, context().scope);
      await ctx.updateHeader(entityId, { title: "Updated" });
    });
    expect(hints).toEqual([
      {
        audience: realtimeKeys.entity(f.orgA, entityId),
        domain: "records",
        entityType: type,
        entityId,
        location:
          (await header(entityId)).accessEntityId === entityId
            ? null
            : (await header(entityId)).accessEntityId,
        aspects: ["detail"],
      },
    ]);
  });
}

test("records made outside an agent turn name no turn", async () => {
  const made = await recordFixtures.project(context());
  expect((await header(made.entityId)).originTurnId).toBeNull();
});

for (const type of createdTypes.filter((value) => recordTypes[value].archive)) {
  test(`archiving a ${type} records who archived it and blocks edits until restore`, async () => {
    const ctx = context();
    const { entityId } = await recordFixtures[type](ctx);
    expect(await setArchived(ctx, await ctx.requireAccess(entityId, "edit"), true)).toBe(true);
    expect(await header(entityId)).toMatchObject({
      archivedAt: expect.any(Date),
      archivedByActorEntityId: f.alice,
    });
    const archived = await ctx.requireAccess(entityId, "edit");
    expect(() => requireUnarchived(archived.entity)).toThrow(ValidationError);
    expect(await setArchived(ctx, archived, true)).toBe(false);
    expect(await setArchived(ctx, archived, false)).toBe(true);
    expect(await header(entityId)).toMatchObject({
      archivedAt: null,
      archivedByActorEntityId: null,
    });
    requireUnarchived((await ctx.requireAccess(entityId, "edit")).entity);
  });
}

test("records whose type does not archive cannot be archived", async () => {
  const ctx = context();
  const type = createdTypes.find((value) => !recordTypes[value].archive)!;
  const { entityId } = await recordFixtures[type](ctx);
  expect(
    await setArchived(ctx, await ctx.requireAccess(entityId, "edit"), true).catch(
      (error: Error) => error,
    ),
  ).toBeInstanceOf(ValidationError);
  expect((await header(entityId)).archivedAt).toBeNull();
});

const identity = { userId: "alice", organizationId: f.orgA };
// Each type builds one record that is searched, then linked, then mentioned. Search and links run
// before any email is verified; a record is built the same way either way.
for (const type of contextEntityTypes) {
  test(`a ${type} supports explicit message attachment and detachment`, async () => {
    await f.verifyEmails();
    const ctx = context();
    const made = await recordFixtures[type](ctx);
    const chat = createAcceptedMessagingService(f.db, identity);
    const channel = await chat.createConversation({ kind: "channel", name: "Associations" });
    await chat.addMembers(channel.id, ["bob@example.com"]);
    const message = await chat.sendMessage(channel.id, "Related context");
    const source = { messageId: message.id };
    const target = { id: made.entityId, type };
    const bobContext = new RepositoryContext(f.db, {
      organizationId: f.orgA,
      actorEntityId: f.bob,
      userId: "bob",
    });
    if (containerSharing(type) === "grants") {
      expect(
        await rejection(
          bobContext.transaction((tx) =>
            attachReference(tx, { userId: "bob", organizationId: f.orgA }, source, target),
          ),
        ),
      ).toBeInstanceOf(AccessDeniedError);
    }
    expect(await ctx.transaction((tx) => attachReference(tx, identity, source, target))).toBe(true);
    expect(
      (await related(ctx, identity, made.entityId, { group: "messages" })).messages!.items,
    ).toMatchObject([{ messageId: message.id, purpose: "association" }]);
    if (containerSharing(type) === "grants") {
      expect(
        await rejection(
          bobContext.transaction((tx) =>
            detachReference(tx, { userId: "bob", organizationId: f.orgA }, source, target),
          ),
        ),
      ).toBeInstanceOf(AccessDeniedError);
    }
    expect(await ctx.transaction((tx) => detachReference(tx, identity, source, target))).toBe(true);
    expect(
      (await related(ctx, identity, made.entityId, { group: "messages" })).messages!.items,
    ).toEqual([]);
  });

  test(`a ${type} is found by its name, shows a link at both ends, and shows a message that mentions it`, async () => {
    const ctx = context();
    const made = await recordFixtures[type](ctx);

    // It is found by its name. A record without a title is found by the label views show for it.
    const query = made.title || made.entityId.slice(-8);
    const found = await contextSearch(ctx, identity, { query, kind: type });
    expect(found.map((row) => row.id)).toContain(made.entityId);

    // Every searchable type with non-title contentSearch is also found by its content.
    const adapter = recordAdapter(type);
    if (adapter.contentSearch && adapter.contentSearch !== "title_only") {
      expect(made.contentQuery).toBeTruthy();
      const byContent = await contextSearch(ctx, identity, {
        query: made.contentQuery!,
        kind: type,
      });
      expect(byContent.map((row) => row.id)).toContain(made.entityId);
    }

    // A linked record shows in the related records of both ends.
    const other = await recordFixtures.contact(ctx);
    await linkRepository(ctx).create({ entityId: made.entityId, otherEntityId: other.entityId });
    const links = async (entityId: string) =>
      (await related(ctx, identity, entityId, { group: "links" })).links!.items;
    expect(await links(made.entityId)).toMatchObject([
      { entityId: other.entityId, entityType: "contact", relation: "related_to" },
    ]);
    expect(await links(other.entityId)).toMatchObject([
      { entityId: made.entityId, entityType: type, relation: "related_to" },
    ]);

    // Mentioning it in a message stores a mention and shows the message on it.
    await f.verifyEmails();
    const chat = createAcceptedMessagingService(f.db, identity);
    const channel = await chat.createConversation({ kind: "channel", name: `${type} talk` });
    const message = await chat.sendMessage(channel.id, `See @[${type}:${made.entityId}]`);
    expect(
      await f.db
        .select({ entityId: messageEntityReferences.entityId })
        .from(messageEntityReferences)
        .where(
          and(
            eq(messageEntityReferences.messageId, message.id),
            eq(messageEntityReferences.purpose, "mention"),
          ),
        ),
    ).toEqual([{ entityId: made.entityId }]);
    const messages = (await related(ctx, identity, made.entityId, { group: "messages" })).messages!;
    expect(messages.items).toMatchObject([{ messageId: message.id, purpose: "mention" }]);
  });
}

for (const type of contextEntityTypes.filter((value) => recordTypes[value].archive)) {
  test(`archiving a ${type} blocks message detach, canRemove, links, and table record cells`, async () => {
    await f.verifyEmails();
    const ctx = context();
    const made = await recordFixtures[type](ctx);
    const other = await recordFixtures.contact(ctx);
    const chat = createAcceptedMessagingService(f.db, identity);
    const channel = await chat.createConversation({ kind: "channel", name: `Archive ${type}` });
    const message = await chat.sendMessage(channel.id, "Attached before archive");
    await ctx.transaction((tx) =>
      attachReference(tx, identity, { messageId: message.id }, { id: made.entityId, type }),
    );
    await f.db
      .insert(organizationApps)
      .values({ organizationId: f.orgA, appId: "tables", enabled: true })
      .onConflictDoUpdate({
        target: [organizationApps.organizationId, organizationApps.appId],
        set: { enabled: true },
      });
    const refColumn = {
      id: crypto.randomUUID(),
      name: "Ref",
      type: "record" as const,
      types: [type],
      multiple: false,
    };
    const table = await tablesRepository(ctx).create(
      createTable.parse({
        requestId: crypto.randomUUID(),
        name: `Refs ${type}`,
        columns: [refColumn],
      }),
    );

    await setArchived(ctx, await ctx.requireAccess(made.entityId, "edit"), true);

    const linksByMessage = await messageWorkLinks(ctx, [message.id]);
    expect(linksByMessage.get(message.id)).toMatchObject([
      { entityId: made.entityId, canRemove: false },
    ]);
    expect(
      await rejection(
        ctx.transaction((tx) =>
          detachReference(tx, identity, { messageId: message.id }, { id: made.entityId, type }),
        ),
      ),
    ).toBeInstanceOf(ValidationError);
    expect(
      await rejection(
        linkRepository(ctx).create({ entityId: made.entityId, otherEntityId: other.entityId }),
      ),
    ).toBeInstanceOf(ValidationError);
    expect(
      await rejection(
        tablesRepository(ctx).mutate(
          mutateRows.parse({
            requestId: crypto.randomUUID(),
            tableId: table.entityId,
            expectedSchemaVersion: 1,
            mutations: [{ action: "create", values: { [refColumn.id]: [made.entityId] } }],
          }),
        ),
      ),
    ).toBeInstanceOf(ValidationError);
  });
}

test("archiving a container blocks referencing its child record in a table cell", async () => {
  const ctx = context();
  const task = await recordFixtures.task(ctx);
  const projectId = (await header(task.entityId)).accessEntityId;
  await f.db
    .insert(organizationApps)
    .values({ organizationId: f.orgA, appId: "tables", enabled: true })
    .onConflictDoUpdate({
      target: [organizationApps.organizationId, organizationApps.appId],
      set: { enabled: true },
    });
  const refColumn = {
    id: crypto.randomUUID(),
    name: "Task",
    type: "record" as const,
    types: ["task" as const],
    multiple: false,
  };
  const table = await tablesRepository(ctx).create(
    createTable.parse({
      requestId: crypto.randomUUID(),
      name: "Container archive check",
      columns: [refColumn],
    }),
  );
  await setArchived(ctx, await ctx.requireAccess(projectId, "edit"), true);
  expect(
    await rejection(
      tablesRepository(ctx).mutate(
        mutateRows.parse({
          requestId: crypto.randomUUID(),
          tableId: table.entityId,
          expectedSchemaVersion: 1,
          mutations: [{ action: "create", values: { [refColumn.id]: [task.entityId] } }],
        }),
      ),
    ),
  ).toBeInstanceOf(ValidationError);
});

const outsider = { userId: "outsider", organizationId: f.orgB };
const bob = { userId: "bob", organizationId: f.orgA };
/** Same-organization people without a grant read only workspace-wide records. */
const grantsOnly = (type: CreatedType) => containerSharing(type) === "grants";

for (const type of contextEntityTypes.filter(grantsOnly)) {
  test(`search, labels and backlinks respect current ${type} access`, async () => {
    await f.verifyEmails();
    const owner = context();
    const reader = new RepositoryContext(f.db, { ...bob, actorEntityId: f.bob });
    const made = await recordFixtures[type](owner);
    const anchor = await recordFixtures.contact(owner);
    await linkRepository(owner).create({ entityId: anchor.entityId, otherEntityId: made.entityId });
    const visible = async (expected: boolean) => {
      const hits = await contextSearch(reader, bob, {
        query: made.title || made.entityId.slice(-8),
        kind: type,
      });
      const labels = await recordLabels(reader, bob, [anchor.entityId, made.entityId]);
      const links = (await related(reader, bob, anchor.entityId, { group: "links" })).links!;
      expect(hits.some((hit) => hit.id === made.entityId)).toBe(expected);
      expect(labels.some((label) => label.id === anchor.entityId)).toBe(true);
      expect(labels.some((label) => label.id === made.entityId)).toBe(expected);
      expect(links.items.map((link) => link.entityId)).toEqual(expected ? [made.entityId] : []);
    };
    await visible(false);
    const container = (await owner.requireAccess(made.entityId, "view")).container;
    if (!recordTypes[container.entityType].share) return;
    const grant = { entityId: container.entityId, actorEntityId: f.bob };
    const permissions = f.forActor(f.alice).permissions;
    await permissions.grant({ ...grant, level: "view" });
    await visible(true);
    await permissions.revoke(grant);
    await visible(false);
  });
}

for (const type of discussionTypes) {
  test(`a ${type} opens one discussion that its readers read and its commenters post in`, async () => {
    await f.verifyEmails();
    const ctx = context();
    const made = await recordFixtures[type](ctx);
    const id = await ensureDiscussion(ctx, made.entityId);
    expect(await ensureDiscussion(ctx, made.entityId)).toBe(id);
    const chat = createAcceptedMessagingService(f.db, identity);
    const sent = await chat.sendMessage(id, "Notes for the record");
    expect((await chat.listMessages(id)).map((message) => message.id)).toEqual([sent.id]);
    expect(
      (await related(ctx, identity, made.entityId, { group: "messages" })).messages!.items,
    ).toMatchObject([{ messageId: sent.id, purpose: "discussion" }]);
    const strangers = grantsOnly(type) ? [outsider, bob] : [outsider];
    for (const stranger of strangers) {
      const theirs = createAcceptedMessagingService(f.db, stranger);
      expect(await rejection(theirs.listMessages(id))).toBeInstanceOf(AccessDeniedError);
      expect(await rejection(theirs.sendMessage(id, "Let me in"))).toBeInstanceOf(
        AccessDeniedError,
      );
    }
  });
}

for (const type of createdTypes.filter((value) => !recordTypes[value].discuss)) {
  test(`a ${type} has no discussion of its own`, async () => {
    const ctx = context();
    const made = await recordFixtures[type](ctx);
    expect(await rejection(ensureDiscussion(ctx, made.entityId))).toBeInstanceOf(AccessDeniedError);
  });
}

async function uploaded() {
  const [file] = await f.db
    .insert(storedFiles)
    .values({
      id: crypto.randomUUID(),
      organizationId: f.orgA,
      uploadedBy: "alice",
      purpose: "file",
      filename: "notes.txt",
      contentType: "text/plain",
      size: 5,
      objectKey: crypto.randomUUID(),
      sha256: "a".repeat(64),
    })
    .returning();
  return file!;
}

const filesOf = (scope: { userId: string; organizationId: string }, actorEntityId: string) =>
  createAttachmentRepository(new RepositoryContext(f.db, { ...scope, actorEntityId }));

for (const type of attachmentTypes) {
  test(`a ${type} takes files that its readers open and strangers cannot`, async () => {
    const ctx = context();
    const made = await recordFixtures[type](ctx);
    const file = await uploaded();
    const files = createAttachmentRepository(ctx);
    await files.add(made.entityId, [file.id]);
    const [attachment] = await files.list(made.entityId);
    expect(attachment).toMatchObject({ fileId: file.id, filename: "notes.txt" });
    expect((await files.content(made.entityId, attachment!.id)).id).toBe(file.id);
    const strangers = [
      filesOf(outsider, f.outsider),
      ...(grantsOnly(type) ? [filesOf(bob, f.bob)] : []),
    ];
    for (const theirs of strangers) {
      expect(await rejection(theirs.list(made.entityId))).toBeInstanceOf(AccessDeniedError);
      expect(await rejection(theirs.content(made.entityId, attachment!.id))).toBeInstanceOf(
        AccessDeniedError,
      );
    }
  });
}

for (const type of createdTypes.filter((value) => !recordTypes[value].attach)) {
  test(`a ${type} takes no files of its own`, async () => {
    const ctx = context();
    const made = await recordFixtures[type](ctx);
    const file = await uploaded();
    expect(
      await rejection(createAttachmentRepository(ctx).add(made.entityId, [file.id])),
    ).toBeInstanceOf(AccessDeniedError);
  });
}

// SAFETY: assignResponsible has exactly one key for each type with a responsible role.
for (const type of Object.keys(assignResponsible) as ResponsibleType[]) {
  test(`assigning a ${type}'s ${recordTypes[type].responsible.label.toLowerCase()} sets the responsible actor`, async () => {
    const ctx = context();
    const { entityId } = await recordFixtures[type](ctx);
    await f.verifyEmails();
    await f.db
      .insert(entityGrants)
      .values({
        organizationId: f.orgA,
        entityId: (await header(entityId)).accessEntityId,
        actorEntityId: f.bob,
        level: "edit",
      })
      .onConflictDoNothing();
    await assignResponsible[type](ctx, entityId, f.bob);
    expect((await header(entityId)).responsibleActorEntityId).toBe(f.bob);
    const notices = await f.db
      .select()
      .from(notifications)
      .where(
        and(
          eq(notifications.entityId, entityId),
          eq(notifications.recipientActorEntityId, f.bob),
          eq(notifications.kind, "assignment"),
        ),
      );
    expect(notices).toHaveLength(1);
    const feed = createFeedService(f.db, { userId: "bob", organizationId: f.orgA });
    expect(await feed.list()).toContainEqual(
      expect.objectContaining({
        id: notices[0]!.id,
        entityId,
        entityType: type,
        title: (await header(entityId)).title,
      }),
    );
    expect(await feed.hasUnread()).toBe(true);
    expect((await feed.groups({ filter: "unread", limit: 20 })).items).toContainEqual(
      expect.objectContaining({ entityId, entityType: type, unreadCount: 1 }),
    );
  });
  test(`assigning a ${type} to yourself sends no assignment notification`, async () => {
    await f.verifyEmails();
    const ctx = context();
    const { entityId } = await recordFixtures[type](ctx);
    await assignResponsible[type](ctx, entityId, f.alice);
    expect(
      await f.db
        .select()
        .from(notifications)
        .where(and(eq(notifications.entityId, entityId), eq(notifications.kind, "assignment"))),
    ).toEqual([]);
  });
}
