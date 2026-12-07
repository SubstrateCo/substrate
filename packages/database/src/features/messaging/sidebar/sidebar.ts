import {
  createSidebarSectionInput,
  renameSidebarSectionInput,
  reorderSidebarSectionsInput,
  sidebarSectionLimits,
  type SidebarSection,
} from "@substrate/contracts/messaging/sidebar";
import { realtimeKeys } from "@substrate/contracts/realtime";

import { effectsFor } from "../../../core/effects";
import type { DatabaseExecutor } from "../../../core/executor";
import type { SessionIdentity } from "../../../core/session/identity";
import type { MessagingSessionResolver } from "../../../core/session/messaging";
import { AccessDeniedError, ValidationError } from "../../../errors";
import { readOperations } from "../read-state/read-state";
import { messagingMessages } from "../schema";
import {
  createSection,
  deleteSection,
  hideConversation,
  listSections,
  orderConversation,
  orderSections,
  placeConversation,
  renameSection,
  requireSection,
} from "./sidebar-store";
import { and, desc, eq, inArray, is, isNull, or } from "drizzle-orm";
import { PgTransaction } from "drizzle-orm/pg-core";

const nameInvalid = `Enter a section name of 1 to ${sidebarSectionLimits.name} characters.`;
const createInput = createSidebarSectionInput.omit({ organizationId: true });
const renameInput = renameSidebarSectionInput.omit({ organizationId: true });
const reorderInput = reorderSidebarSectionsInput.omit({ organizationId: true });

/** Refreshes the conversation lists on the person's own devices. */
export function sidebarChanged(tx: DatabaseExecutor, organizationId: string, actorId: string) {
  effectsFor(tx).hint({
    audience: realtimeKeys.actor(organizationId, actorId),
    domain: "messaging",
    scope: "sidebar",
  });
}

/**
 * A person's own sidebar sections. A person changes them here; an agent changes its owner's
 * through its tools (`features/mcp/messaging/sidebar.ts`).
 */
export function sidebarOperations(
  db: DatabaseExecutor,
  scope: Readonly<SessionIdentity>,
  authenticate: MessagingSessionResolver,
) {
  async function owner(tx: DatabaseExecutor) {
    if (scope.actorEntityId) throw new AccessDeniedError();
    const { actor } = await authenticate(tx);
    return { organizationId: scope.organizationId, actorEntityId: actor.entityId };
  }

  function write<T>(work: (tx: DatabaseExecutor) => Promise<T>) {
    return is(db, PgTransaction) ? work(db) : db.transaction(work);
  }

  /** Reads the timeline and every unread thread of a conversation through their newest message. */
  async function readAll(tx: DatabaseExecutor, conversationId: string) {
    const reads = readOperations(tx, scope, authenticate);
    const unread = (await reads.unreadCounts()).find(
      (row) => row.conversationId === conversationId,
    );
    if (!unread) return;
    const threadIds = [...new Set(unread.unreadReplyThreadIds)];
    const newest = await tx
      .selectDistinctOn([messagingMessages.threadId], {
        id: messagingMessages.id,
        threadId: messagingMessages.threadId,
      })
      .from(messagingMessages)
      .where(
        and(
          eq(messagingMessages.conversationId, conversationId),
          or(
            unread.firstUnreadMessageId ? isNull(messagingMessages.threadId) : undefined,
            threadIds.length ? inArray(messagingMessages.threadId, threadIds) : undefined,
          ),
        ),
      )
      .orderBy(
        messagingMessages.threadId,
        desc(messagingMessages.createdAt),
        desc(messagingMessages.id),
      );
    for (const message of newest)
      await reads.markRead(
        conversationId,
        message.id,
        message.threadId ? { threadId: message.threadId } : {},
      );
  }

  return {
    /** The person's own sections, in their order. */
    async listSidebarSections(): Promise<SidebarSection[]> {
      return listSections(db, await owner(db));
    },

    async createSidebarSection(input: { name: string; conversationId?: string }) {
      const valid = createInput.safeParse(input);
      if (!valid.success) throw new ValidationError(nameInvalid);
      const { name, conversationId } = valid.data;
      return write(async (tx) => {
        const person = await owner(tx);
        const section = await createSection(tx, person, name);
        if (conversationId) await placeConversation(tx, person, conversationId, section.id);
        sidebarChanged(tx, person.organizationId, person.actorEntityId);
        return section;
      });
    },

    async renameSidebarSection(sectionId: string, name: string) {
      const valid = renameInput.safeParse({ sectionId, name });
      if (!valid.success) throw new ValidationError(nameInvalid);
      return write(async (tx) => {
        const person = await owner(tx);
        const section = await renameSection(tx, person, valid.data.sectionId, valid.data.name);
        sidebarChanged(tx, person.organizationId, person.actorEntityId);
        return section;
      });
    },

    /** Deletes a section. Its conversations go back to the built-in sections. */
    async deleteSidebarSection(sectionId: string) {
      return write(async (tx) => {
        const person = await owner(tx);
        await deleteSection(tx, person, sectionId);
        sidebarChanged(tx, person.organizationId, person.actorEntityId);
        return { id: sectionId };
      });
    },

    /** Sets the order of every section. The list must name each section once. */
    async reorderSidebarSections(sectionIds: string[]) {
      const input = reorderInput.safeParse({ sectionIds });
      if (!input.success) throw new ValidationError("Invalid section order.");
      return write(async (tx) => {
        const person = await owner(tx);
        await orderSections(tx, person, input.data.sectionIds);
        sidebarChanged(tx, person.organizationId, person.actorEntityId);
        return listSections(tx, person);
      });
    },

    /**
     * Hides a direct conversation from the person's sidebar until someone posts again, or shows
     * it again. Hiding reads its unread messages, so no badge counts what the sidebar hides.
     */
    async hideConversation(conversationId: string, hidden: boolean) {
      return write(async (tx) => {
        const person = await owner(tx);
        await hideConversation(tx, person, conversationId, hidden);
        if (hidden) await readAll(tx, conversationId);
        sidebarChanged(tx, person.organizationId, person.actorEntityId);
        return { conversationId, hidden };
      });
    },

    /** Files a conversation into one of the person's sections, or back to a built-in one. */
    async moveToSidebarSection(conversationId: string, sectionId: string | null) {
      return write(async (tx) => {
        const person = await owner(tx);
        if (sectionId) await requireSection(tx, person, sectionId);
        await placeConversation(tx, person, conversationId, sectionId);
        sidebarChanged(tx, person.organizationId, person.actorEntityId);
        return { conversationId, sectionId };
      });
    },

    /**
     * Places a conversation in one of the person's sections, or in the built-in ones, right after
     * another conversation there, or first.
     */
    async placeInSidebar(
      conversationId: string,
      sectionId: string | null,
      afterConversationId: string | null,
    ) {
      return write(async (tx) => {
        const person = await owner(tx);
        if (sectionId) await requireSection(tx, person, sectionId);
        await orderConversation(tx, person, conversationId, sectionId, afterConversationId);
        sidebarChanged(tx, person.organizationId, person.actorEntityId);
        return { conversationId, sectionId, afterConversationId };
      });
    },
  };
}
