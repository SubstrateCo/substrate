import {
  hideableKinds,
  sidebarSectionLimits,
  type SidebarSection,
} from "@substrate/contracts/messaging/sidebar";

import type { DatabaseExecutor } from "../../../core/executor";
import { AccessDeniedError, mapPostgresError, ValidationError } from "../../../errors";
import { messagingConversations, messagingParticipants } from "../schema";
import { messagingSidebarSections } from "./sidebar.schema";
import { and, asc, count, eq, inArray, isNull, sql } from "drizzle-orm";

/** The person whose sidebar it is: always a person, never an agent. */
export type SidebarOwner = { organizationId: string; actorEntityId: string };

const duplicateName = {
  uniqueConstraint: {
    messaging_sidebar_sections_name_unique: "You already have a section with this name.",
  },
};

export const ownedBy = (person: SidebarOwner) =>
  and(
    eq(messagingSidebarSections.organizationId, person.organizationId),
    eq(messagingSidebarSections.actorEntityId, person.actorEntityId),
  );

/** The person's sections, in sidebar order. */
export function listSections(
  tx: DatabaseExecutor,
  person: SidebarOwner,
): Promise<SidebarSection[]> {
  return tx
    .select({ id: messagingSidebarSections.id, name: messagingSidebarSections.name })
    .from(messagingSidebarSections)
    .where(ownedBy(person))
    .orderBy(asc(messagingSidebarSections.position), asc(messagingSidebarSections.id));
}

export async function requireSection(tx: DatabaseExecutor, person: SidebarOwner, id: string) {
  const [section] = await tx
    .select({ id: messagingSidebarSections.id })
    .from(messagingSidebarSections)
    .where(and(ownedBy(person), eq(messagingSidebarSections.id, id)));
  if (!section) throw new AccessDeniedError();
}

/** The person's section with this name, ignoring case. */
export async function sectionNamed(tx: DatabaseExecutor, person: SidebarOwner, name: string) {
  const [section] = await tx
    .select({ id: messagingSidebarSections.id, name: messagingSidebarSections.name })
    .from(messagingSidebarSections)
    .where(and(ownedBy(person), sql`lower(${messagingSidebarSections.name}) = lower(${name})`));
  return section;
}

/** Adds a section after the person's last one. */
export async function createSection(
  tx: DatabaseExecutor,
  person: SidebarOwner,
  name: string,
): Promise<SidebarSection> {
  const [existing] = await tx
    .select({
      total: count(),
      next: sql<number>`coalesce(max(${messagingSidebarSections.position}) + 1, 0)::int`,
    })
    .from(messagingSidebarSections)
    .where(ownedBy(person));
  if ((existing?.total ?? 0) >= sidebarSectionLimits.sections)
    throw new ValidationError(`You can have up to ${sidebarSectionLimits.sections} sections.`);
  const [section] = await tx
    .insert(messagingSidebarSections)
    .values({ ...person, name, position: existing?.next ?? 0 })
    .returning({ id: messagingSidebarSections.id, name: messagingSidebarSections.name })
    .catch((error: Error) => mapPostgresError(error, duplicateName));
  return section!;
}

export async function renameSection(
  tx: DatabaseExecutor,
  person: SidebarOwner,
  id: string,
  name: string,
) {
  const [section] = await tx
    .update(messagingSidebarSections)
    .set({ name })
    .where(and(ownedBy(person), eq(messagingSidebarSections.id, id)))
    .returning({ id: messagingSidebarSections.id, name: messagingSidebarSections.name })
    .catch((error: Error) => mapPostgresError(error, duplicateName));
  if (!section) throw new AccessDeniedError();
  return section;
}

/** Deletes a section. Its conversations go back to the built-in sections. */
export async function deleteSection(tx: DatabaseExecutor, person: SidebarOwner, id: string) {
  await requireSection(tx, person, id);
  await tx
    .update(messagingParticipants)
    .set({ sidebarSectionId: null })
    .where(
      and(
        eq(messagingParticipants.sidebarSectionId, id),
        eq(messagingParticipants.actorEntityId, person.actorEntityId),
      ),
    );
  await tx
    .delete(messagingSidebarSections)
    .where(and(ownedBy(person), eq(messagingSidebarSections.id, id)));
}

/** Sets the order of every section. The list must name each of the person's sections once. */
export async function orderSections(tx: DatabaseExecutor, person: SidebarOwner, ids: string[]) {
  const current = await listSections(tx, person);
  if (
    new Set(ids).size !== ids.length ||
    ids.length !== current.length ||
    !current.every((section) => ids.includes(section.id))
  )
    throw new ValidationError("The order must list each of your sections once.");
  for (const [position, id] of ids.entries())
    await tx
      .update(messagingSidebarSections)
      .set({ position })
      .where(and(ownedBy(person), eq(messagingSidebarSections.id, id)));
}

/**
 * Files a conversation the person has joined. Record discussions are not in the sidebar. The
 * caller checks that a section belongs to the person; the foreign key also enforces it.
 */
export async function placeConversation(
  tx: DatabaseExecutor,
  person: SidebarOwner,
  conversationId: string,
  sectionId: string | null,
) {
  const moved = await tx
    .update(messagingParticipants)
    .set({ sidebarSectionId: sectionId })
    .where(
      and(
        eq(messagingParticipants.conversationId, conversationId),
        eq(messagingParticipants.actorEntityId, person.actorEntityId),
        isNull(messagingParticipants.leftAt),
        inArray(
          messagingParticipants.conversationId,
          tx
            .select({ id: messagingConversations.id })
            .from(messagingConversations)
            .where(
              and(
                eq(messagingConversations.id, conversationId),
                isNull(messagingConversations.subjectEntityId),
              ),
            ),
        ),
      ),
    )
    .returning({ conversationId: messagingParticipants.conversationId });
  if (!moved.length) throw new AccessDeniedError();
}

/**
 * Hides a direct conversation the person has joined from their sidebar, or shows it again.
 * Returns the hidden time, or null when shown.
 */
export async function hideConversation(
  tx: DatabaseExecutor,
  person: SidebarOwner,
  conversationId: string,
  hidden: boolean,
) {
  const [row] = await tx
    .update(messagingParticipants)
    .set({ sidebarHiddenAt: hidden ? sql`now()` : null })
    .where(
      and(
        eq(messagingParticipants.conversationId, conversationId),
        eq(messagingParticipants.actorEntityId, person.actorEntityId),
        isNull(messagingParticipants.leftAt),
        inArray(
          messagingParticipants.conversationId,
          tx
            .select({ id: messagingConversations.id })
            .from(messagingConversations)
            .where(
              and(
                eq(messagingConversations.id, conversationId),
                inArray(messagingConversations.kind, hideableKinds),
              ),
            ),
        ),
      ),
    )
    .returning({ hiddenAt: messagingParticipants.sidebarHiddenAt });
  if (!row) throw new AccessDeniedError();
  return row.hiddenAt;
}

/** The section of each conversation the person has joined, among the given conversations. */
export async function placements(tx: DatabaseExecutor, person: SidebarOwner, ids: string[]) {
  if (!ids.length) return new Map<string, SidebarSection>();
  const rows = await tx
    .select({
      conversationId: messagingParticipants.conversationId,
      id: messagingSidebarSections.id,
      name: messagingSidebarSections.name,
    })
    .from(messagingParticipants)
    .innerJoin(
      messagingSidebarSections,
      eq(messagingSidebarSections.id, messagingParticipants.sidebarSectionId),
    )
    .where(
      and(
        inArray(messagingParticipants.conversationId, ids),
        eq(messagingParticipants.actorEntityId, person.actorEntityId),
        isNull(messagingParticipants.leftAt),
      ),
    );
  return new Map(rows.map(({ conversationId, id, name }) => [conversationId, { id, name }]));
}
