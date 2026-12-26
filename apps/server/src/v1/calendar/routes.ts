import {
  calendarConnect,
  calendarEventParams,
  calendarEventRange,
  calendarParams,
  calendarUpdate,
  contactMeetings,
  contactParams,
  providerAccountParams,
} from "@substrate/contracts/calendar/input";
import { workspaceInput } from "@substrate/contracts/workspace";

import type { Endpoints } from "../../shared/endpoint";
import type { CalendarService } from "./service";
import { Hono } from "hono";

export function createCalendarRoutes(service: CalendarService, ep: Endpoints) {
  return new Hono()
    .get("/settings", ...ep.workspaceResult("query", workspaceInput, service.settings))
    .get(
      "/accounts/:credentialAccountId/calendars",
      ...ep.workspaceParamResult(
        providerAccountParams,
        "query",
        workspaceInput,
        (s, { credentialAccountId }) => service.providerCalendars(s, credentialAccountId),
      ),
    )
    .post("/connect", ...ep.workspaceResult("json", calendarConnect, service.connect))
    .patch(
      "/calendars/:calendarEntityId",
      ...ep.workspaceParamResult(calendarParams, "json", calendarUpdate, (s, param, body) => {
        const { organizationId: _, ...settings } = body;
        return service.update(s, { ...settings, ...param });
      }),
    )
    .post(
      "/calendars/:calendarEntityId/disconnect",
      ...ep.workspaceParamWrite(calendarParams, "json", workspaceInput, (s, param) =>
        s.repositories.calendar.disconnect(param),
      ),
    )
    .post(
      "/calendars/:calendarEntityId/backfill",
      ...ep.workspaceParamResult(
        calendarParams,
        "json",
        workspaceInput,
        (s, { calendarEntityId }) => service.backfill(s, calendarEntityId),
      ),
    )
    .post(
      "/calendars/:calendarEntityId/sync",
      ...ep.workspaceParamResult(
        calendarParams,
        "json",
        workspaceInput,
        (s, { calendarEntityId }) => service.syncNow(s, calendarEntityId),
      ),
    )
    .get(
      "/events",
      ...ep.workspace("query", calendarEventRange, (s, query) => {
        const { organizationId: _, ...range } = query;
        return s.repositories.calendar.events(range);
      }),
    )
    .get(
      "/events/:entityId",
      ...ep.workspaceParam(calendarEventParams, "query", workspaceInput, (s, { entityId }) =>
        s.repositories.calendar.event(entityId),
      ),
    )
    .get(
      "/contacts/:contactEntityId/meetings",
      ...ep.workspaceParam(contactParams, "query", contactMeetings, (s, param, { limit }) =>
        s.repositories.calendar.contactMeetings({ ...param, limit }),
      ),
    );
}
