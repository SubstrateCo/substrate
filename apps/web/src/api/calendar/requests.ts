import { type ApiInput, readResult } from "@substrate/contracts/http-result";

import { api, get, jsonRequest } from "../client";

type Workspace = { organizationId: string };
const calendar = api.calendar;

export const getCalendarSettings = get(calendar.settings.$get);

export const listProviderCalendars = ({
  data: { credentialAccountId, ...query },
  signal,
}: ApiInput<Workspace & { credentialAccountId: string }>) =>
  readResult(
    calendar.accounts[":credentialAccountId"].calendars.$get(
      { param: { credentialAccountId }, query },
      { init: { signal } },
    ),
  );

export const connectCalendars = jsonRequest(calendar.connect.$post);

export const updateCalendar = ({
  data: { calendarEntityId, ...json },
  signal,
}: ApiInput<
  Workspace & { calendarEntityId: string; recordsInteractions?: boolean; paused?: boolean }
>) =>
  readResult(
    calendar.calendars[":calendarEntityId"].$patch(
      { param: { calendarEntityId }, json },
      { init: { signal } },
    ),
  );

export const runCalendarAction = ({
  data: { calendarEntityId, action, ...json },
  signal,
}: ApiInput<Workspace & { calendarEntityId: string; action: CalendarAction }>) => {
  const route = calendar.calendars[":calendarEntityId"];
  const request = { param: { calendarEntityId }, json };
  const init = { init: { signal } };
  if (action === "disconnect") return readResult(route.disconnect.$post(request, init));
  if (action === "sync") return readResult(route.sync.$post(request, init));
  return readResult(route.backfill.$post(request, init));
};

export type CalendarAction = "disconnect" | "backfill" | "sync";

export const listCalendarEvents = get(calendar.events.$get);

export const getCalendarEvent = ({
  data: { entityId, ...query },
  signal,
}: ApiInput<Workspace & { entityId: string }>) =>
  readResult(
    calendar.events[":entityId"].$get({ param: { entityId }, query }, { init: { signal } }),
  );

export const listContactMeetings = ({
  data: { contactEntityId, organizationId, limit },
  signal,
}: ApiInput<Workspace & { contactEntityId: string; limit?: number }>) =>
  readResult(
    calendar.contacts[":contactEntityId"].meetings.$get(
      {
        param: { contactEntityId },
        query: { organizationId, limit: limit === undefined ? undefined : String(limit) },
      },
      { init: { signal } },
    ),
  );

export const getInteractionSources = jsonRequest(calendar["interaction-sources"].$post);
