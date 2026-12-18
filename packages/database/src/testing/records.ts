import type { OptionalAppId } from "@substrate/contracts/apps";
import { createFolder, saveFile } from "@substrate/contracts/files/library";
import { createInterface } from "@substrate/contracts/interfaces/definition";
import type { EntityType, recordTypes } from "@substrate/contracts/records";
import { createTable, mutateRows } from "@substrate/contracts/tables/input";

import { organizationApps } from "../core/apps/schema";
import { user } from "../core/authentication/schema";
import type { RepositoryContext } from "../core/repository-context";
import { storedFiles } from "../core/storage/schema";
import { calendarRepository } from "../features/calendar/repository";
import { calendarEvents } from "../features/calendar/schema";
import { companiesRepository } from "../features/contacts/companies";
import { contactApplicationRepository } from "../features/contacts/repository";
import { contextContactInteractionRepository } from "../features/context/interactions/contact-interactions";
import { crmRepository } from "../features/crm/repository";
import { libraryRepository } from "../features/files/library/library";
import { interfacesRepository } from "../features/interfaces/repository";
import { createMessagingService } from "../features/messaging/service";
import { projectRepository } from "../features/projects/repository";
import { tablesRepository } from "../features/tables/repository";
import { taskRepository } from "../features/tasks/repository";
import { linkCalendarAccount, providerEvent, syncCalendarEvents } from "./calendar";
import { eq } from "drizzle-orm";

/** A record made through its domain's create path, and the title its entity should hold. */
export interface MadeRecord {
  entityId: string;
  title: string;
  /** A word or substring in non-title content columns, for types with `contentSearch`. */
  contentQuery?: string;
}

/** Entity types that people create. Actors are provisioned with accounts, not created here. */
export type CreatedType = Exclude<EntityType, "actor">;

/** Entity types whose registry entry names a responsible actor. */
export type ResponsibleType = {
  [Type in EntityType]: (typeof recordTypes)[Type] extends { responsible: object } ? Type : never;
}[EntityType];

async function enable(ctx: RepositoryContext, appId: OptionalAppId) {
  await ctx.db
    .insert(organizationApps)
    .values({ organizationId: ctx.scope.organizationId, appId, enabled: true })
    .onConflictDoUpdate({
      target: [organizationApps.organizationId, organizationApps.appId],
      set: { enabled: true },
    });
}

async function project(ctx: RepositoryContext) {
  const row = await projectRepository(ctx).create({
    name: "Launch",
    description: "Quarterly roadmap milestone.",
  });
  return { entityId: row.entityId, title: "Launch", contentQuery: "roadmap" };
}

async function contact(ctx: RepositoryContext) {
  const row = await contactApplicationRepository(ctx).createContact({
    displayName: "Ada Park",
    notes: "Prefers morning briefings.",
  });
  return { entityId: row.entityId, title: "Ada Park", contentQuery: "briefings" };
}

async function company(ctx: RepositoryContext) {
  const row = await companiesRepository(ctx).createCompany({
    name: "Northwind",
    domain: "northwind.example",
    summary: "Enterprise logistics provider.",
  });
  return { entityId: row.entityId, title: "Northwind", contentQuery: "logistics" };
}

async function table(ctx: RepositoryContext) {
  await enable(ctx, "tables");
  const row = await tablesRepository(ctx).create(
    createTable.parse({ requestId: crypto.randomUUID(), name: "Tracker" }),
  );
  return { entityId: row.entityId, title: "Tracker" };
}

/** Needs `ctx.scope.userId`, the calendar's owner. */
async function calendar(ctx: RepositoryContext) {
  await enable(ctx, "calendar");
  const credentialAccountId = await linkCalendarAccount(ctx.db, ctx.scope.userId!);
  const [row] = await calendarRepository(ctx).connect({
    credentialAccountId,
    calendars: [
      {
        providerCalendarId: "primary@example.com",
        name: "Work",
        color: null,
        timeZone: "UTC",
        isPrimary: true,
      },
    ],
  });
  return { entityId: row!.entityId, title: "Work" };
}

/**
 * One fixture for each created entity type. A new entity type does not compile until it adds
 * one, so the record conformance tests cover it.
 */
export const recordFixtures: Record<CreatedType, (ctx: RepositoryContext) => Promise<MadeRecord>> =
  {
    channel: async (ctx) => {
      await ctx.db.update(user).set({ emailVerified: true }).where(eq(user.id, ctx.scope.userId!));
      const row = await createMessagingService(ctx.db, {
        userId: ctx.scope.userId!,
        organizationId: ctx.scope.organizationId,
      }).createConversation({ kind: "channel", name: "Launch" }, ctx.scope);
      return { entityId: row.id, title: "Launch" };
    },
    file_folder: async (ctx) => {
      const row = await libraryRepository(ctx).createFolder(
        createFolder.parse({ requestId: crypto.randomUUID(), name: "Meetings" }),
      );
      return { entityId: row.entityId, title: row.name };
    },
    file: async (ctx) => {
      const id = crypto.randomUUID();
      await ctx.db.insert(storedFiles).values({
        id,
        organizationId: ctx.scope.organizationId,
        uploadedByActorEntityId: ctx.scope.actorEntityId,
        purpose: "file",
        filename: "Transcript.txt",
        contentType: "text/plain",
        size: 10,
        objectKey: `test/${id}`,
        sha256: "test",
      });
      const row = await libraryRepository(ctx).save(
        saveFile.parse({
          requestId: crypto.randomUUID(),
          file: { type: "uploaded_file", fileId: id },
        }),
      );
      return { entityId: row.entityId, title: row.name };
    },
    project,
    task: async (ctx) => {
      const { entityId } = await project(ctx);
      const row = await taskRepository(ctx).create({
        projectEntityId: entityId,
        title: "Ship",
        description: "Verify release telemetry.",
      });
      return { entityId: row.entityId, title: "Ship", contentQuery: "telemetry" };
    },
    contact,
    // A root record with several participants: one call with two contacts.
    contact_interaction: async (ctx) => {
      const [first, second] = [await contact(ctx), await contact(ctx)];
      const row = await contextContactInteractionRepository(ctx).createInteraction({
        participants: [first.entityId, second.entityId],
        kind: "call",
        occurredAt: new Date("2026-11-12T10:00:00Z"),
        summary: "Intro call\nWe talked about pricing.",
      });
      return { entityId: row.entityId, title: "Intro call", contentQuery: "pricing" };
    },
    company,
    deal: async (ctx) => {
      const { entityId } = await company(ctx);
      const crm = crmRepository(ctx);
      const row = await crm.createDeal({
        title: "Renewal",
        companyEntityId: entityId,
        stageId: (await crm.ensurePipeline())[0]!.id,
        summary: "Annual enterprise expansion.",
      });
      return { entityId: row.entityId, title: "Renewal", contentQuery: "expansion" };
    },
    table,
    table_row: async (ctx) => {
      await enable(ctx, "tables");
      const name = { id: crypto.randomUUID(), name: "Name", type: "text" };
      const tables = tablesRepository(ctx);
      // The first text column is the primary column, so the row's title is its name cell.
      const { entityId } = await tables.create(
        createTable.parse({ requestId: crypto.randomUUID(), name: "Tracker", columns: [name] }),
      );
      const { rows } = await tables.mutate(
        mutateRows.parse({
          requestId: crypto.randomUUID(),
          tableId: entityId,
          expectedSchemaVersion: 1,
          mutations: [{ action: "create", values: { [name.id]: "  Kickoff  " } }],
        }),
      );
      return { entityId: rows[0]!.entityId, title: "Kickoff" };
    },
    calendar,
    calendar_event: async (ctx) => {
      const { entityId } = await calendar(ctx);
      await syncCalendarEvents(ctx.db, entityId, [
        providerEvent({
          providerEventId: "standup",
          title: "Standup",
          description: "Review sprint blockers.",
          location: "Atrium",
        }),
      ]);
      const [row] = await ctx.db
        .select({ entityId: calendarEvents.entityId })
        .from(calendarEvents)
        .where(eq(calendarEvents.calendarEntityId, entityId));
      return { entityId: row!.entityId, title: "Standup", contentQuery: "blockers" };
    },
    interface: async (ctx) => {
      await enable(ctx, "interfaces");
      const row = await interfacesRepository(ctx).create(
        createInterface.parse({
          requestId: crypto.randomUUID(),
          name: "Pipeline board",
          description: "Executive forecast overview.",
          definition: {
            spec: {
              root: "heading",
              elements: { heading: { type: "Heading", props: { text: "Pipeline" } } },
            },
          },
        }),
      );
      return { entityId: row.entityId, title: "Pipeline board", contentQuery: "forecast" };
    },
  };

/**
 * Makes `actorEntityId` responsible for the record through its domain's write path. A new type
 * with a responsible role does not compile until it adds one.
 */
export const assignResponsible: Record<
  ResponsibleType,
  (ctx: RepositoryContext, entityId: string, actorEntityId: string) => Promise<void>
> = {
  task: async (ctx, entityId, actorEntityId) => {
    // An assignee must read the project.
    const task = await taskRepository(ctx).get(entityId);
    if (actorEntityId !== ctx.scope.actorEntityId)
      await projectRepository(ctx).share(task.projectEntityId, actorEntityId, "edit");
    await taskRepository(ctx).update(entityId, { assigneeActorEntityId: actorEntityId });
  },
  deal: async (ctx, entityId, actorEntityId) => {
    const crm = crmRepository(ctx);
    await crm.assignOwner(entityId, {
      ownerActorEntityId: actorEntityId,
      expectedOwnerActorEntityId: ctx.scope.actorEntityId,
      expectedVersion: (await crm.getDeal(entityId)).deal.version,
      accessDecision: "keep_restricted",
    });
  },
};
