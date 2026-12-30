import type { McpInput, McpOutput } from "@substrate/contracts/agent-tools/tools";
import { compareSidebarOrder, type RecordSidebarAction } from "@substrate/contracts/record-sidebar";

import { requireOpenAccess } from "../../core/entities/archive";
import { entities } from "../../core/entities/schema";
import { recordSidebarRepository } from "../../core/record-sidebar/repository";
import { RepositoryContext } from "../../core/repository-context";
import type { SessionIdentity } from "../../core/session/identity";
import { AccessDeniedError, ValidationError } from "../../errors";
import { findSidebarOwner, mcpSidebarTools } from "./messaging/sidebar";
import { and, eq, inArray } from "drizzle-orm";

export function mcpRecordSidebarTools(ctx: RepositoryContext, identity: SessionIdentity) {
  async function ownerContext(context: RepositoryContext) {
    const owner = await findSidebarOwner(context.db, identity);
    if (!owner) throw new AccessDeniedError();
    return RepositoryContext.forExecutor(context.db, {
      ...context.scope,
      actorEntityId: owner.actorEntityId,
    });
  }

  return {
    async list(
      input: McpInput<"list_sidebar_sections">,
    ): Promise<McpOutput<"list_sidebar_sections">> {
      const type = input.recordType;
      if (!type) return mcpSidebarTools(ctx, identity).list();
      const sidebar = await recordSidebarRepository(await ownerContext(ctx)).get(type);
      const grouped = sidebar.items
        .filter((item) => item.sectionId !== null)
        .sort(compareSidebarOrder);
      const rows = grouped.length
        ? await ctx.db
            .select({ id: entities.entityId, name: entities.title })
            .from(entities)
            .where(
              and(
                eq(entities.organizationId, ctx.scope.organizationId),
                inArray(
                  entities.entityId,
                  grouped.map(({ id }) => id),
                ),
                ctx.readable(entities.entityId),
              ),
            )
        : [];
      const names = new Map(rows.map((row) => [row.id, row.name]));
      return {
        sections: sidebar.sections.map((section) => ({
          ...section,
          records: grouped
            .filter((item) => item.sectionId === section.id && names.has(item.id))
            .map(({ id }) => ({ id, name: names.get(id)! })),
        })),
      };
    },

    async update(
      input: McpInput<"update_sidebar_sections">,
    ): Promise<McpOutput<"update_sidebar_sections">> {
      const type = input.recordType;
      if (!type) return mcpSidebarTools(ctx, identity).update(input);
      const ids = input.updates.flatMap((item) =>
        item.action === "move" ? (item.recordIds ?? []) : [],
      );
      if (ids.length > 50 || new Set(ids).size !== ids.length)
        throw new ValidationError("Move at most 50 records in total, each in only one move.");
      const names = input.updates
        .filter((item) => item.action !== "move")
        .map((item) => item.section.toLowerCase());
      if (new Set(names).size !== names.length)
        throw new ValidationError("Supply each sidebar group only once. Nothing was changed.");
      return ctx.transaction(async (tx) => {
        const repository = recordSidebarRepository(await ownerContext(tx));
        let sidebar = await repository.get(type);
        const apply = async (action: RecordSidebarAction) => {
          sidebar = await repository.mutate(type, action);
        };
        const named = (name: string) =>
          sidebar.sections.find((section) => section.name.toLowerCase() === name.toLowerCase());
        const touched = new Set<string>();
        const records: McpOutput<"update_sidebar_sections">["records"] = [];
        for (const item of input.updates) {
          if (item.action === "move") {
            if (!item.recordIds) throw new ValidationError("With recordType, supply recordIds.");
            const references = [
              ...item.recordIds,
              ...(item.afterRecordId ? [item.afterRecordId] : []),
            ];
            for (const access of await tx.requireAccessAll(references, "view", { type }))
              requireOpenAccess(access);
            if (item.afterRecordId && item.recordIds.includes(item.afterRecordId))
              throw new ValidationError(
                "afterRecordId must not be one of the records being moved.",
              );
            let section = item.section === null ? undefined : named(item.section);
            const created = item.section !== null && !section;
            if (created) {
              await apply({ action: "create", name: item.section! });
              section = named(item.section!);
            }
            const sectionId = section?.id ?? null;
            let after = item.afterRecordId;
            if (after === undefined) {
              const moving = new Set(item.recordIds);
              after =
                sidebar.items
                  .filter((row) => row.sectionId === sectionId && !moving.has(row.id))
                  .sort(compareSidebarOrder)
                  .at(-1)?.id ?? null;
            }
            for (const entityId of item.recordIds) {
              await apply({ action: "place", entityId, sectionId, afterEntityId: after });
              after = entityId;
            }
            records.push({
              action: "move",
              section: section ? { ...section, created } : null,
              recordIds: item.recordIds,
            });
          } else {
            const section = named(item.section);
            if (!section)
              throw new ValidationError(
                `Your owner has no group named "${item.section}" in this sidebar. Use list_sidebar_sections with the same recordType to find their groups.`,
              );
            if (touched.has(section.id))
              throw new ValidationError(
                "Supply each sidebar group only once, even after renaming it.",
              );
            touched.add(section.id);
            if (item.action === "delete") await apply({ action: "delete", sectionId: section.id });
            else {
              if (item.action === "rename")
                await apply({ action: "rename", sectionId: section.id, name: item.name });
              if (item.position !== undefined) {
                const order = sidebar.sections
                  .map(({ id }) => id)
                  .filter((id) => id !== section.id);
                order.splice(Math.min(item.position - 1, order.length), 0, section.id);
                await apply({ action: "reorder", sectionIds: order });
              }
            }
            records.push({
              action: item.action,
              deleted: item.action === "delete",
              sections: sidebar.sections,
            });
          }
        }
        return { records };
      });
    },
  };
}
