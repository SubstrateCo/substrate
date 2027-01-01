import {
  compareSidebarOrder,
  hideableKinds,
  placeInSidebarOrder,
  sidebarSectionLimits,
  type SidebarSection,
} from "@substrate/contracts/messaging/sidebar";

import { actors } from "../../../core/actors/schema";
import { inTransaction, type DatabaseExecutor } from "../../../core/executor";
import {
  AccessDeniedError,
  ConflictError,
  mapPostgresError,
  ValidationError,
} from "../../../errors";
import { messagingConversations, messagingParticipants } from "../schema";
import { messagingSidebarSections } from "./sidebar.schema";
import { and, asc, count, eq, inArray, isNull, sql, type SQL } from "drizzle-orm";

/** The person whose sidebar it is: always a person, never an agent. */
export type SidebarOwner = { organizationId: string; actorEntityId: string };

const duplicateName = {
  uniqueConstraint: {
    messaging_sidebar_sections_name_unique: "You already have a section with this name.",
  },
};

/** The person's live participation in the conversation, when the conversation matches `kind`. */
function joinedParticipant(
  tx: DatabaseExecutor,
  person: SidebarOwner,
  conversationId: string,
  kind: SQL,
) {
  return and(
    eq(messagingParticipants.conversationId, conversationId),
    eq(messagingParticipants.actorEntityId, person.actorEntityId),
    isNull(messagingParticipants.leftAt),
    inArray(
      messagingParticipants.conversationId,
      tx
        .select({ id: messagingConversations.id })
        .from(messagingConversations)
        .where(and(eq(messagingConversations.id, conversationId), kind)),
    ),
  );
}

const ownedBy = (person: SidebarOwner) =>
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

/** Serialize section creates and reorders for this owner, including an empty sidebar. */
async function claimSectionOwner(db: DatabaseExecutor, person: SidebarOwner) {
  await db
    .update(actors)
    .set({ disabledAt: sql`${actors.disabledAt}` })
    .where(
      and(
        eq(actors.organizationId, person.organizationId),
        eq(actors.entityId, person.actorEntityId),
      ),
    );
}

/** Adds a section after the person's last one. */
export async function createSection(
  tx: DatabaseExecutor,
  person: SidebarOwner,
  name: string,
): Promise<SidebarSection> {
  return inTransaction(tx, async (db) => {
    await claimSectionOwner(db, person);
    const [existing] = await db
      .select({
        total: count(),
        next: sql<number>`coalesce(max(${messagingSidebarSections.position}) + 1, 0)::int`,
      })
      .from(messagingSidebarSections)
      .where(ownedBy(person));
    if ((existing?.total ?? 0) >= sidebarSectionLimits.sections)
      throw new ValidationError(`You can have up to ${sidebarSectionLimits.sections} sections.`);
    const [section] = await db
      .insert(messagingSidebarSections)
      .values({ ...person, name, position: existing?.next ?? 0 })
      .returning({ id: messagingSidebarSections.id, name: messagingSidebarSections.name })
      .catch((error: Error) => mapPostgresError(error, duplicateName));
    return section!;
  });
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
    .set({ sidebarSectionId: null, sidebarSortKey: null })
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
  return inTransaction(tx, async (db) => {
    await claimSectionOwner(db, person);
    const current = await listSections(db, person);
    if (
      new Set(ids).size !== ids.length ||
      ids.length !== current.length ||
      !current.every((section) => ids.includes(section.id))
    )
      throw new ValidationError("The order must list each of your sections once.");
    if (!ids.length) return;
    await db
      .update(messagingSidebarSections)
      .set({
        position: sql`case ${messagingSidebarSections.id}
          ${sql.join(
            ids.map((id, position) => sql`when ${id}::uuid then ${position}::int`),
            sql` `,
          )} end`,
      })
      .where(ownedBy(person));
  });
}

/**
 * Files a conversation the person has joined. Record discussions are not in the sidebar. The
 * caller checks that a section belongs to the person; the foreign key also enforces it. A
 * conversation that changes section goes to the end of its new one.
 */
export async function placeConversation(
  tx: DatabaseExecutor,
  person: SidebarOwner,
  conversationId: string,
  sectionId: string | null,
) {
  const moved = await tx
    .update(messagingParticipants)
    .set({
      sidebarSectionId: sectionId,
      sidebarSortKey: sql`CASE WHEN ${messagingParticipants.sidebarSectionId} IS NOT DISTINCT FROM ${sectionId}::uuid
        THEN ${messagingParticipants.sidebarSortKey} END`,
    })
    .where(
      joinedParticipant(tx, person, conversationId, isNull(messagingConversations.subjectEntityId)),
    )
    .returning({ conversationId: messagingParticipants.conversationId });
  if (!moved.length) throw new AccessDeniedError();
}

class StaleOrder extends ConflictError {}

/**
 * Places a conversation the person has joined right after another in a section, or first when
 * `afterId` is null. A move writes one row; see `placeInSidebarOrder` for the rare exceptions.
 * The caller checks that a section belongs to the person.
 */
export async function orderConversation(
  tx: DatabaseExecutor,
  person: SidebarOwner,
  conversationId: string,
  sectionId: string | null,
  afterId: string | null,
) {
  const inSection = sectionId
    ? eq(messagingParticipants.sidebarSectionId, sectionId)
    : isNull(messagingParticipants.sidebarSectionId);
  const readRows = () =>
    tx
      .select({
        id: messagingParticipants.conversationId,
        sidebarSortKey: messagingParticipants.sidebarSortKey,
      })
      .from(messagingParticipants)
      .innerJoin(
        messagingConversations,
        eq(messagingConversations.id, messagingParticipants.conversationId),
      )
      .where(
        and(
          inSection,
          eq(messagingParticipants.actorEntityId, person.actorEntityId),
          isNull(messagingParticipants.leftAt),
          isNull(messagingConversations.subjectEntityId),
        ),
      )
      .orderBy(asc(messagingConversations.createdAt), asc(messagingConversations.id));
  for (let attempt = 0; ; attempt++) {
    const rows = await readRows();
    const keys = placeInSidebarOrder(rows.sort(compareSidebarOrder), conversationId, afterId);
    if (!keys) throw new ValidationError("The sidebar changed. Try again.");
    const previous = new Map(rows.map((row) => [row.id, row.sidebarSortKey]));
    const write = async (db: DatabaseExecutor) => {
      // Overlapping moves must write shared rows in the same order.
      for (const id of [...keys.keys()].sort()) {
        const oldKey = previous.get(id);
        const unchanged =
          oldKey === undefined
            ? undefined
            : and(
                inSection,
                sql`${messagingParticipants.sidebarSortKey} is not distinct from ${oldKey}::text`,
              );
        const [updated] = await db
          .update(messagingParticipants)
          .set({ sidebarSortKey: keys.get(id), sidebarSectionId: sectionId })
          .where(
            and(
              joinedParticipant(db, person, id, isNull(messagingConversations.subjectEntityId)),
              unchanged,
            ),
          )
          .returning({ id: messagingParticipants.conversationId });
        if (!updated) {
          if (oldKey === undefined) throw new AccessDeniedError();
          throw new StaleOrder("The sidebar changed. Try again.");
        }
      }
    };
    try {
      // Roll back partial key assignments before recomputing from the winning move.
      return await (keys.size > 1 ? tx.transaction(write) : write(tx));
    } catch (error) {
      if (!(error instanceof StaleOrder) || attempt >= 2) throw error;
    }
  }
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
      joinedParticipant(
        tx,
        person,
        conversationId,
        inArray(messagingConversations.kind, hideableKinds),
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
