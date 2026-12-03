import { queryKeys } from "../keys";
import { expectInvalidates } from "../test-support";
import { invalidateCalendars } from "./mutations";
import { test } from "bun:test";

test("calendar changes and account unlinks refresh that organization's calendars only", () =>
  expectInvalidates(
    (client) => invalidateCalendars(client, "org"),
    [
      queryKeys.calendarSettings("org"),
      queryKeys.calendarEvents("org"),
      queryKeys.calendarEvent("org", "event"),
    ],
    [
      queryKeys.contacts("org"),
      queryKeys.contactInteractions("org"),
      queryKeys.calendarSettings("other"),
      queryKeys.calendarEvent("other", "event"),
    ],
  ));
