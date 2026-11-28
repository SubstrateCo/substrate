import type { McpInput } from "@substrate/contracts/agent-tools/tools";

import type { RepositoryContext } from "../../core/repository-context";
import { calendarRepository } from "../calendar/repository";
import { earliestFirstPagination } from "./pagination";

/** Calendar reads for agents. They read synced rows only and never call a provider. */
export function mcpCalendarTools(ctx: RepositoryContext) {
  const calendar = calendarRepository(ctx);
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
      return p.page(rows, (row) => ({ id: row.entityId, ms: Date.parse(row.startsAt) }));
    },
    event: (input: McpInput<"get_calendar_event">) => calendar.event(input.eventId),
  };
}
