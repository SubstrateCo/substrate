import type { McpInput } from "@substrate/contracts/agent-tools/tools";

import { user } from "../../core/authentication/schema";
import { contactIdentifiers, contacts } from "../../core/contacts/schema";
import { member } from "../../core/organizations/schema";
import type { RepositoryContext } from "../../core/repository-context";
import { isOwnerAttendee } from "../calendar/ownership";
import { calendarRepository } from "../calendar/repository";
import { calendarEventAttendees } from "../calendar/schema";
import { earliestFirstPagination } from "./pagination";
import { and, asc, eq, inArray, not, sql } from "drizzle-orm";

const listedPeople = 10;

/** Calendar reads for agents. They read synced rows only and never call a provider. */
export function mcpCalendarTools(ctx: RepositoryContext) {
  const calendar = calendarRepository(ctx);
  const org = ctx.scope.organizationId;

  /** The other people invited to each event, and what the workspace knows about them. */
  async function invited(eventIds: string[]) {
    if (!eventIds.length) return new Map<string, never[]>();
    const rows = await ctx.db
      .select({
        eventEntityId: calendarEventAttendees.eventEntityId,
        email: calendarEventAttendees.email,
        normalizedEmail: calendarEventAttendees.normalizedEmail,
        name: calendarEventAttendees.displayName,
      })
      .from(calendarEventAttendees)
      .where(
        and(
          eq(calendarEventAttendees.organizationId, org),
          inArray(calendarEventAttendees.eventEntityId, eventIds),
          not(isOwnerAttendee()),
          eq(calendarEventAttendees.isResource, false),
        ),
      )
      .orderBy(asc(calendarEventAttendees.normalizedEmail));
    const emails = [...new Set(rows.map((row) => row.normalizedEmail))];
    const memberEmail = sql<string>`lower(${user.email})`;
    const contactEmail = sql<string>`lower(${contactIdentifiers.normalizedValue})`;
    const [teammates, known] = emails.length
      ? await Promise.all([
          ctx.db
            .selectDistinct({ email: memberEmail })
            .from(user)
            .innerJoin(member, eq(member.userId, user.id))
            .where(
              and(
                eq(member.organizationId, org),
                eq(user.emailVerified, true),
                inArray(memberEmail, emails),
              ),
            ),
          ctx.db
            .selectDistinct({ email: contactEmail })
            .from(contactIdentifiers)
            .innerJoin(
              contacts,
              and(
                eq(contacts.organizationId, contactIdentifiers.organizationId),
                eq(contacts.entityId, contactIdentifiers.contactEntityId),
              ),
            )
            .where(
              and(
                eq(contactIdentifiers.organizationId, org),
                eq(contactIdentifiers.type, "email"),
                inArray(contactEmail, emails),
                ctx.readable(contacts.entityId, "view", "contact"),
              ),
            ),
        ])
      : [[], []];
    const teammate = new Set(teammates.map((row) => row.email));
    const contact = new Set(known.map((row) => row.email));
    const who = (email: string) => {
      if (teammate.has(email)) return "teammate" as const;
      return contact.has(email) ? ("contact" as const) : ("unknown" as const);
    };
    const people = new Map<
      string,
      { name: string | null; email: string; who: ReturnType<typeof who> }[]
    >();
    for (const row of rows)
      people.set(row.eventEntityId, [
        ...(people.get(row.eventEntityId) ?? []),
        { name: row.name, email: row.email, who: who(row.normalizedEmail) },
      ]);
    return people;
  }

  return {
    async list() {
      const items = await calendar.list();
      return {
        items: items.map((item) => ({
          entityId: item.entityId,
          name: item.name,
          provider: item.provider,
          color: item.color,
          timeZone: item.timeZone,
          isPrimary: item.isPrimary,
          syncStatus: item.syncStatus,
          lastSyncedAt: item.lastSyncedAt,
        })),
      };
    },
    async events(input: McpInput<"list_calendar_events">) {
      const p = earliestFirstPagination(ctx.scope, "list_calendar_events", input);
      const rows = await calendar.events({
        from: input.from,
        until: input.until,
        calendarEntityIds: input.calendarEntityIds,
        query: input.query,
        page: { after: p.after, take: p.take },
      });
      const page = p.page(rows, (row) => ({ id: row.entityId, ms: Date.parse(row.startsAt) }));
      const people = await invited(page.items.map((item) => item.entityId));
      const searched = input.calendarEntityIds;
      return {
        items: page.items.map((item) => ({
          ...item,
          people: (people.get(item.entityId) ?? []).slice(0, listedPeople),
        })),
        nextCursor: page.nextCursor,
        outOfDateCalendars: (await calendar.list())
          .filter(
            (item) =>
              item.syncStatus !== "active" && (!searched || searched.includes(item.entityId)),
          )
          .map((item) => ({ name: item.name, syncStatus: item.syncStatus })),
      };
    },
    event: (input: McpInput<"get_calendar_event">) => calendar.event(input.eventId),
  };
}
