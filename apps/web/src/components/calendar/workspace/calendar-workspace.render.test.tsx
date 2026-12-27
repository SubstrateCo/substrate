import "@/components/test-support";
import type { CalendarSettingsView, CalendarEventSummary } from "@substrate/contracts/calendar";

import type { ReactNode } from "react";

import { calendarAccount, calendarEvent, calendarView } from "@/lib/calendar/test-support";
import { act, render } from "@testing-library/react";
import { expect, mock, test } from "bun:test";

const router = await import("@tanstack/react-router");
await mock.module("@tanstack/react-router", () => ({
  ...router,
  useNavigate: () => () => {},
  Link: ({ children }: { children: ReactNode }) => <span>{children}</span>,
}));
await mock.module("@/components/workspace/workspace-scope-context", () => ({
  useWorkspaceScope: () => ({ organizationId: "org", userId: "user" }),
}));
await mock.module("@/components/layout/sheet/use-panel-return", () => ({
  usePanelReturn: () => () => {},
}));
await mock.module("../event/calendar-event-panel", () => ({ CalendarEventPanel: () => null }));
await mock.module("../settings/calendar-settings", () => ({ CalendarSettings: () => null }));
await mock.module("@/hooks/timing/use-change-clock", () => ({
  ChangeClock: () => null,
}));
await mock.module("./calendar-month", () => ({
  CalendarMonth: ({ events }: { events: CalendarEventSummary[] }) => (
    <section aria-label="Month events">
      {events.map((event) => (
        <p key={event.entityId}>{event.entityId}</p>
      ))}
    </section>
  ),
}));
const requests = await import("@/api/calendar/requests");
let settings: Promise<CalendarSettingsView>;
let events: CalendarEventSummary[] = [];
await mock.module("@/api/calendar/requests", () => ({
  ...requests,
  getCalendarSettings: () => settings,
  listCalendarEvents: async () => events,
}));
const { QueryClient, QueryClientProvider } = await import("@tanstack/react-query");
const { PageLayout } = await import("@/components/layout/page-layout");
const { TooltipProvider } = await import("@/components/ui/tooltip");
const { CalendarWorkspace } = await import("./calendar-workspace");
const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
function mount(hidden: string[] = []) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: Infinity } },
  });
  const ui = render(
    <QueryClientProvider client={client}>
      <TooltipProvider>
        <PageLayout id="calendar" aria-label="Calendar">
          <CalendarWorkspace view="month" date="2026-12-10" hidden={hidden} />
        </PageLayout>
      </TooltipProvider>
    </QueryClientProvider>,
  );
  return {
    ui,
    close: () => {
      ui.unmount();
      client.clear();
    },
  };
}

test("hiding the preferred calendar retains another visible copy of the same meeting", async () => {
  const own = calendarView({ name: "Mine", entityId: "mine", isPrimary: true });
  const shared = calendarView({ name: "Shared", entityId: "shared" });
  settings = Promise.resolve({
    providers: ["google"],
    detachedCalendars: [],
    accounts: [calendarAccount({ credentialAccountId: "account", calendars: [own, shared] })],
  });
  const times = {
    startsAt: "2026-12-10T10:00:00Z",
    endsAt: "2026-12-10T11:00:00Z",
    icalUid: "same",
  };
  events = [
    calendarEvent({ ...times, entityId: "preferred-copy", calendarEntityId: "mine" }),
    calendarEvent({ ...times, entityId: "remaining-copy", calendarEntityId: "shared" }),
  ];
  const f = mount(["mine"]);
  try {
    await act(settle);
    expect(f.ui.getByText("remaining-copy")).toBeDefined();
    expect(f.ui.queryByText("preferred-copy")).toBeNull();
  } finally {
    f.close();
  }
});

test("unknown settings show loading rather than an empty calendar, then remove paging for no calendars", async () => {
  const pending = Promise.withResolvers<CalendarSettingsView>();
  settings = pending.promise;
  events = [];
  const f = mount();
  try {
    await act(settle);
    expect(f.ui.getByRole("status", { name: "Loading events" })).toBeDefined();
    expect(f.ui.queryByText("No calendars connected")).toBeNull();
    expect(f.ui.queryByRole("region", { name: "Month events" })).toBeNull();
    pending.resolve({ providers: ["google"], accounts: [], detachedCalendars: [] });
    await act(settle);
    expect(f.ui.getByText("No calendars connected")).toBeDefined();
    expect(f.ui.queryByRole("status", { name: "Loading events" })).toBeNull();
    expect(f.ui.queryByRole("button", { name: "Next month" })).toBeNull();
    expect(f.ui.queryByRole("region", { name: "Month events" })).toBeNull();
  } finally {
    pending.resolve({ providers: [], accounts: [], detachedCalendars: [] });
    f.close();
  }
});
