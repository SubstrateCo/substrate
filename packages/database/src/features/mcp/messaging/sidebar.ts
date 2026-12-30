import type { McpInput, McpOutput } from "@substrate/contracts/agent-tools/tools";

import { actors } from "../../../core/actors/schema";
import type { DatabaseExecutor } from "../../../core/executor";
import type { RepositoryContext } from "../../../core/repository-context";
import type { SessionIdentity } from "../../../core/session/identity";
import { AccessDeniedError, ValidationError } from "../../../errors";
import { loadConversation, visibleConversations } from "../../messaging/access";
import { activeChannel } from "../../messaging/channel-record";
import { conversationDisplayName } from "../../messaging/display-name";
import { messagingConversations, messagingParticipants } from "../../messaging/schema";
import { sidebarChanged } from "../../messaging/sidebar/sidebar";
import {
  createSection,
  deleteSection,
  listSections,
  orderSections,
  placeConversation,
  renameSection,
  sectionNamed,
  type SidebarOwner,
} from "../../messaging/sidebar/sidebar-store";
import { and, asc, eq, isNotNull, isNull } from "drizzle-orm";

/** The person whose sidebar the caller organizes: the agent's owner, or the person themselves. */
async function sidebarOwner(
  db: DatabaseExecutor,
  identity: SessionIdentity,
): Promise<SidebarOwner> {
  const owner = await findSidebarOwner(db, identity);
  if (!owner) throw new AccessDeniedError();
  return owner;
}

export async function findSidebarOwner(
  db: DatabaseExecutor,
  identity: SessionIdentity,
): Promise<SidebarOwner | undefined> {
  const [row] = await db
    .select({ id: actors.entityId })
    .from(actors)
    .where(
      and(
        eq(actors.organizationId, identity.organizationId),
        eq(actors.userId, identity.userId),
        eq(actors.type, "human"),
      ),
    );
  return row && { organizationId: identity.organizationId, actorEntityId: row.id };
}

export function mcpSidebarTools(ctx: RepositoryContext, identity: SessionIdentity) {
  return {
    async list(): Promise<McpOutput<"list_sidebar_sections">> {
      const { db } = ctx;
      const owner = await sidebarOwner(db, identity);
      const sections = await listSections(db, owner);
      // Only conversations the caller can open, so a group never names one it cannot read.
      const rows = await db
        .select({
          id: messagingConversations.id,
          kind: messagingConversations.kind,
          name: conversationDisplayName(db, {
            userId: identity.userId,
            excludeActorId: ctx.scope.actorEntityId,
          }),
          sectionId: messagingParticipants.sidebarSectionId,
        })
        .from(messagingParticipants)
        .innerJoin(
          messagingConversations,
          eq(messagingConversations.id, messagingParticipants.conversationId),
        )
        .where(
          and(
            eq(messagingParticipants.actorEntityId, owner.actorEntityId),
            isNull(messagingParticipants.leftAt),
            isNotNull(messagingParticipants.sidebarSectionId),
            visibleConversations(db, identity),
            activeChannel(),
          ),
        )
        .orderBy(asc(messagingConversations.createdAt), asc(messagingConversations.id));
      return {
        sections: sections.map((section) => ({
          ...section,
          conversations: rows
            .filter((row) => row.sectionId === section.id)
            .map(({ id, kind, name }) => ({ id, kind, name })),
        })),
      };
    },

    async moveOne(input: { conversationIds: string[]; section: string | null }) {
      const conversationIds = [...new Set(input.conversationIds)];
      return ctx.transaction(async (tx) => {
        const owner = await sidebarOwner(tx.db, identity);
        for (const id of conversationIds) await loadConversation(tx.db, identity, id);
        let section: { id: string; name: string; created: boolean } | null = null;
        if (input.section) {
          const existing = await sectionNamed(tx.db, owner, input.section);
          section = existing
            ? { ...existing, created: false }
            : { ...(await createSection(tx.db, owner, input.section)), created: true };
        }
        for (const id of conversationIds)
          await placeConversation(tx.db, owner, id, section?.id ?? null).catch((error: Error) => {
            if (!(error instanceof AccessDeniedError)) throw error;
            throw new ValidationError(
              `Conversation ${id} cannot be grouped: your owner must be a member of it, and record discussions cannot be grouped. Nothing was moved.`,
            );
          });
        sidebarChanged(tx.db, owner.organizationId, owner.actorEntityId);
        return { section, conversationIds };
      });
    },

    async update(
      input: McpInput<"update_sidebar_sections">,
    ): Promise<McpOutput<"update_sidebar_sections">> {
      const { updates } = input;
      const ids = updates.flatMap((item) =>
        item.action === "move" ? (item.conversationIds ?? []) : [],
      );
      if (ids.length > 50 || new Set(ids).size !== ids.length)
        throw new ValidationError(
          "Move at most 50 conversations in total, with each conversation in only one move.",
        );
      const names = updates
        .filter((item) => item.action !== "move")
        .map((item) => item.section.toLowerCase());
      if (new Set(names).size !== names.length)
        throw new ValidationError("Supply each sidebar group only once. Nothing was changed.");
      const sectionIds = new Set<string>();
      return ctx.transaction(async (tx) => {
        const records: McpOutput<"update_sidebar_sections">["records"] = [];
        for (const item of updates) {
          const tools = mcpSidebarTools(tx, identity);
          if (item.action === "move") {
            if (!item.conversationIds)
              throw new ValidationError("For conversations, supply conversationIds.");
            records.push({
              action: item.action,
              ...(await tools.moveOne({
                conversationIds: item.conversationIds,
                section: item.section,
              })),
            });
          } else {
            const owner = await sidebarOwner(tx.db, identity);
            const section = await sectionNamed(tx.db, owner, item.section);
            if (section && sectionIds.has(section.id))
              throw new ValidationError(
                "Supply each sidebar group only once, even after renaming it. Nothing was changed.",
              );
            if (section) sectionIds.add(section.id);
            records.push({
              ...(await tools.updateOne({ ...item, delete: item.action === "delete" })),
              action: item.action,
            });
          }
        }
        return { records };
      });
    },

    async updateOne(input: {
      section: string;
      name?: string;
      position?: number;
      delete?: boolean;
    }) {
      const changes = input.name !== undefined || input.position !== undefined;
      if (input.delete && changes)
        throw new ValidationError("To delete a group, leave name and position out.");
      if (!input.delete && !changes)
        throw new ValidationError("Set name to rename the group, position to move it, or delete.");
      return ctx.transaction(async (tx) => {
        const owner = await sidebarOwner(tx.db, identity);
        const section = await sectionNamed(tx.db, owner, input.section);
        if (!section) {
          const names = (await listSections(tx.db, owner)).map((group) => group.name);
          throw new ValidationError(
            names.length
              ? `Your owner has no group named "${input.section}". Their groups: ${names.join(", ")}.`
              : "Your owner has no sidebar groups yet. Use update_sidebar_sections with a move update to create one.",
          );
        }
        if (input.delete) await deleteSection(tx.db, owner, section.id);
        if (input.name !== undefined) await renameSection(tx.db, owner, section.id, input.name);
        if (input.position !== undefined) {
          const others = (await listSections(tx.db, owner))
            .map((group) => group.id)
            .filter((id) => id !== section.id);
          others.splice(Math.min(input.position - 1, others.length), 0, section.id);
          await orderSections(tx.db, owner, others);
        }
        sidebarChanged(tx.db, owner.organizationId, owner.actorEntityId);
        return { deleted: input.delete ?? false, sections: await listSections(tx.db, owner) };
      });
    },
  };
}
