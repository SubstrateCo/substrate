import { realtimeKeys } from "@substrate/contracts/realtime";
import {
  compareSidebarOrder,
  placeInSidebarOrder,
  recordSidebarMutation,
  type RecordSidebar,
  type RecordSidebarAction,
  type RecordSidebarType,
} from "@substrate/contracts/record-sidebar";

import { AccessDeniedError, ConflictError, mapPostgresError, ValidationError } from "../../errors";
import { requireOpenAccess } from "../entities/archive";
import { entities } from "../entities/schema";
import type { RepositoryContext } from "../repository-context";
import { recordSidebarItems, recordSidebarScopes, recordSidebarSections } from "./schema";
import { and, asc, eq, isNull, sql } from "drizzle-orm";

export function recordSidebarRepository(context: RepositoryContext) {
  const { organizationId, actorEntityId } = context.scope;
  const owner = { organizationId, actorEntityId };
  const owned = (
    table: typeof recordSidebarScopes | typeof recordSidebarSections | typeof recordSidebarItems,
    type: RecordSidebarType,
  ) =>
    and(
      eq(table.organizationId, organizationId),
      eq(table.actorEntityId, actorEntityId),
      eq(table.entityType, type),
    );

  async function get(type: RecordSidebarType): Promise<RecordSidebar> {
    await context.requireActiveActor();
    const sections = await context.db
      .select({
        id: recordSidebarSections.id,
        name: recordSidebarSections.name,
      })
      .from(recordSidebarSections)
      .where(owned(recordSidebarSections, type))
      .orderBy(asc(recordSidebarSections.position), asc(recordSidebarSections.id));
    const items = await context.db
      .select({
        id: entities.entityId,
        sectionId: recordSidebarItems.sectionId,
        sidebarSortKey: recordSidebarItems.sidebarSortKey,
      })
      .from(entities)
      .leftJoin(
        recordSidebarItems,
        and(
          owned(recordSidebarItems, type),
          eq(recordSidebarItems.recordEntityId, entities.entityId),
        ),
      )
      .where(
        and(
          eq(entities.organizationId, organizationId),
          eq(entities.entityType, type),
          isNull(entities.archivedAt),
          context.readable(entities.entityId),
        ),
      )
      .orderBy(asc(entities.title), asc(entities.entityId));
    return { sections, items };
  }

  async function mutate(
    type: RecordSidebarType,
    action: RecordSidebarAction,
  ): Promise<RecordSidebar> {
    const parsed = recordSidebarMutation.safeParse({ ...action, organizationId, entityType: type });
    if (!parsed.success) throw new ValidationError("Invalid sidebar change.");
    action = parsed.data;
    void context.effects;
    await context.requireActiveActor();
    return context.transaction(async (ctx) => {
      const scope = { ...owner, entityType: type };
      await ctx.db.insert(recordSidebarScopes).values(scope).onConflictDoNothing();
      const [current] = await ctx.db
        .select({ version: recordSidebarScopes.version })
        .from(recordSidebarScopes)
        .where(owned(recordSidebarScopes, type));
      const [claimed] = await ctx.db
        .update(recordSidebarScopes)
        .set({ version: sql`${recordSidebarScopes.version} + 1` })
        .where(
          and(owned(recordSidebarScopes, type), eq(recordSidebarScopes.version, current!.version)),
        )
        .returning({ version: recordSidebarScopes.version });
      if (!claimed) throw new ConflictError("The sidebar changed. Try again.");
      const repository = recordSidebarRepository(ctx);
      const before = await repository.get(type);
      const requireSection = (id: string) => {
        if (!before.sections.some((section) => section.id === id)) throw new AccessDeniedError();
      };
      const requireRecord = async (id: string) => {
        requireOpenAccess(await ctx.requireAccess(id, "view", { type }));
      };
      const place = async (
        entityId: string,
        sectionId: string | null,
        afterEntityId: string | null,
      ) => {
        if (sectionId !== null) requireSection(sectionId);
        await requireRecord(entityId);
        const rows = before.items.filter((row) => row.sectionId === sectionId);
        if (afterEntityId !== null) {
          if (!rows.some((row) => row.id === afterEntityId)) throw new AccessDeniedError();
          await requireRecord(afterEntityId);
        }
        const keys = placeInSidebarOrder(rows.sort(compareSidebarOrder), entityId, afterEntityId);
        if (!keys) throw new ValidationError("Invalid sidebar position.");
        for (const [id, key] of keys) {
          await ctx.db
            .insert(recordSidebarItems)
            .values({
              ...scope,
              recordEntityId: id,
              sectionId,
              sidebarSortKey: key,
            })
            .onConflictDoUpdate({
              target: [
                recordSidebarItems.organizationId,
                recordSidebarItems.actorEntityId,
                recordSidebarItems.entityType,
                recordSidebarItems.recordEntityId,
              ],
              set: { sectionId, sidebarSortKey: key },
            });
        }
      };
      switch (action.action) {
        case "create": {
          if (before.sections.length >= 50)
            throw new ValidationError("You can have up to 50 sections.");
          const [section] = await ctx.db
            .insert(recordSidebarSections)
            .values({
              ...scope,
              name: action.name,
              position: before.sections.length,
            })
            .returning({ id: recordSidebarSections.id })
            .catch((error: Error) =>
              mapPostgresError(error, {
                uniqueConstraint: {
                  record_sidebar_sections_name_unique: "You already have a section with this name.",
                },
              }),
            );
          if (action.entityId) {
            before.sections.push({ id: section!.id, name: action.name });
            await place(action.entityId, section!.id, null);
          }
          break;
        }
        case "rename":
          requireSection(action.sectionId);
          await ctx.db
            .update(recordSidebarSections)
            .set({ name: action.name })
            .where(
              and(
                owned(recordSidebarSections, type),
                eq(recordSidebarSections.id, action.sectionId),
              ),
            )
            .catch((error: Error) =>
              mapPostgresError(error, {
                uniqueConstraint: {
                  record_sidebar_sections_name_unique: "You already have a section with this name.",
                },
              }),
            );
          break;
        case "delete":
          requireSection(action.sectionId);
          await ctx.db
            .delete(recordSidebarItems)
            .where(
              and(
                owned(recordSidebarItems, type),
                eq(recordSidebarItems.sectionId, action.sectionId),
              ),
            );
          await ctx.db
            .delete(recordSidebarSections)
            .where(
              and(
                owned(recordSidebarSections, type),
                eq(recordSidebarSections.id, action.sectionId),
              ),
            );
          for (const [position, section] of before.sections
            .filter((section) => section.id !== action.sectionId)
            .entries())
            await ctx.db
              .update(recordSidebarSections)
              .set({ position })
              .where(
                and(owned(recordSidebarSections, type), eq(recordSidebarSections.id, section.id)),
              );
          break;
        case "reorder":
          if (
            new Set(action.sectionIds).size !== action.sectionIds.length ||
            action.sectionIds.length !== before.sections.length ||
            before.sections.some((section) => !action.sectionIds.includes(section.id))
          )
            throw new ValidationError("The order must list each of your sections once.");
          for (const [position, id] of action.sectionIds.entries())
            await ctx.db
              .update(recordSidebarSections)
              .set({ position })
              .where(and(owned(recordSidebarSections, type), eq(recordSidebarSections.id, id)));
          break;
        case "place":
          await place(action.entityId, action.sectionId, action.afterEntityId);
      }
      ctx.effects.hint({
        audience: realtimeKeys.actor(organizationId, actorEntityId),
        domain: "record-sidebar",
      });
      return repository.get(type);
    });
  }
  return { get, mutate };
}
