import {
  interactionDirectory,
  type InteractionDirectory,
} from "@substrate/contracts/context/interactions";

import { companies } from "../../../core/contacts/companies.schema";
import { parseInput } from "../../../core/contacts/inputs";
import {
  hasParticipant,
  readableInteractionPeriod,
} from "../../../core/contacts/interactions/interaction-workspace.repository";
import {
  contactInteractions,
  interactionParticipants,
} from "../../../core/contacts/interactions/interactions.schema";
import { contacts } from "../../../core/contacts/schema";
import { headerOn } from "../../../core/entities/header";
import { entities } from "../../../core/entities/schema";
import type { RepositoryContext } from "../../../core/repository-context";
import { containsText } from "../../../core/search/matching";
import { interactionScope } from "../../crm/activity/timeline";
import { interactionCalendarFilter } from "./interaction-calendar-filter";
import { and, asc, desc, eq, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";

export async function interactionDirectoryPage(
  context: RepositoryContext,
  input: InteractionDirectory,
) {
  const value = parseInput(interactionDirectory, input);
  const pageSize = value.pageSize ?? 25;
  const { db } = context;
  const count = sql<number>`count(distinct ${contactInteractions.entityId})`.mapWith(Number);
  const last = sql<Date>`max(${contactInteractions.occurredAt})`;
  const table = value.type === "people" ? contacts : companies;
  const entityType = value.type === "people" ? "contact" : "company";
  const header = alias(entities, "directory_record");
  const name = header.title;
  let order = desc(last);
  if (value.sort === "name") order = asc(name);
  if (value.sort === "count") order = desc(count);
  let countCondition;
  if (value.countOperator === "less than") countCondition = sql`${count} < ${value.count}`;
  if (value.countOperator === "equal to") countCondition = sql`${count} = ${value.count}`;
  if (value.countOperator === "greater than") countCondition = sql`${count} > ${value.count}`;
  if (value.countOperator === "between")
    countCondition = sql`${count} between ${value.count} and ${value.countUntil}`;
  const interactionsOf =
    value.type === "people"
      ? hasParticipant(context, eq(interactionParticipants.contactEntityId, contacts.entityId))
      : interactionScope(context, "company", companies.entityId);
  const participant = alias(interactionParticipants, "directory_participant");
  const rows = await db
    .select({
      entityId: table.entityId,
      name,
      count,
      contacts: sql<number>`count(distinct ${participant.contactEntityId})`.mapWith(Number),
      last,
    })
    .from(table)
    .innerJoin(header, headerOn(header, table))
    .innerJoin(
      contactInteractions,
      and(eq(contactInteractions.organizationId, table.organizationId), interactionsOf),
    )
    .leftJoin(
      participant,
      and(
        eq(participant.organizationId, contactInteractions.organizationId),
        eq(participant.interactionEntityId, contactInteractions.entityId),
      ),
    )
    .where(
      and(
        eq(table.organizationId, context.scope.organizationId),
        context.readable(table.entityId, "view", entityType),
        readableInteractionPeriod(context, value),
        interactionCalendarFilter(context, value),
        value.search ? containsText(name, value.search) : undefined,
      ),
    )
    .groupBy(table.entityId, name)
    .having(and(countCondition, value.repeat ? sql`${count} >= 2` : undefined))
    .orderBy(order, asc(table.entityId))
    .offset(value.offset ?? 0)
    .limit(pageSize + 1);
  return { items: rows.slice(0, pageSize), more: rows.length > pageSize };
}
