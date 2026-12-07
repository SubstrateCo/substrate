import { readResult } from "@substrate/contracts/http-result";
import type { GoogleLinkTarget } from "@substrate/contracts/integrations/google-link";

import { api } from "@/api/client";

const calendar = api.calendar;

export type CalendarAction = "disconnect" | "backfill" | "sync";

/** Calendar over the mobile API, the same routes the web reads. */
export const calendarApi = {
  settings: (organizationId: string, signal?: AbortSignal) =>
    readResult(calendar.settings.$get({ query: { organizationId } }, { init: { signal } })),
  providerCalendars: (organizationId: string, credentialAccountId: string, signal?: AbortSignal) =>
    readResult(
      calendar.accounts[":credentialAccountId"].calendars.$get(
        { param: { credentialAccountId }, query: { organizationId } },
        { init: { signal } },
      ),
    ),
  connect: (
    organizationId: string,
    input: { credentialAccountId: string; providerCalendarIds: string[] },
  ) => readResult(calendar.connect.$post({ json: { organizationId, ...input } })),
  update: (
    organizationId: string,
    {
      calendarEntityId,
      ...json
    }: { calendarEntityId: string; recordsInteractions?: boolean; paused?: boolean },
  ) =>
    readResult(
      calendar.calendars[":calendarEntityId"].$patch({
        param: { calendarEntityId },
        json: { organizationId, ...json },
      }),
    ),
  action: (organizationId: string, calendarEntityId: string, action: CalendarAction) => {
    const route = calendar.calendars[":calendarEntityId"];
    const request = { param: { calendarEntityId }, json: { organizationId } };
    if (action === "disconnect") return readResult(route.disconnect.$post(request));
    if (action === "sync") return readResult(route.sync.$post(request));
    return readResult(route.backfill.$post(request));
  },
  events: (organizationId: string, range: { from: string; until: string }, signal?: AbortSignal) =>
    readResult(calendar.events.$get({ query: { organizationId, ...range } }, { init: { signal } })),
  event: (organizationId: string, entityId: string, signal?: AbortSignal) =>
    readResult(
      calendar.events[":entityId"].$get(
        { param: { entityId }, query: { organizationId } },
        { init: { signal } },
      ),
    ),
  contactMeetings: (
    organizationId: string,
    contactEntityId: string,
    limit: number,
    signal?: AbortSignal,
  ) =>
    readResult(
      calendar.contacts[":contactEntityId"].meetings.$get(
        { param: { contactEntityId }, query: { organizationId, limit: String(limit) } },
        { init: { signal } },
      ),
    ),
  googleLinkTicket: (target: GoogleLinkTarget) =>
    readResult(
      api.integrations.google["link-tickets"].$post({ json: { product: "calendar", target } }),
    ),
};
