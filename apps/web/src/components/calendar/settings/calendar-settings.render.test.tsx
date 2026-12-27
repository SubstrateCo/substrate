import "@/components/test-support";
import type { CalendarSettingsView } from "@substrate/contracts/calendar";

import type { ReconnectStatusState } from "./use-reconnect-toast";
import { calendarAccount, calendarView } from "@/lib/calendar/test-support";
import { act, fireEvent, render, waitFor } from "@testing-library/react";
import { expect, mock, test } from "bun:test";

const router = await import("@tanstack/react-router");
await mock.module("@tanstack/react-router", () => ({ ...router, useNavigate: () => () => {} }));
await mock.module("@/components/workspace/workspace-scope-context", () => ({
  useWorkspaceScope: () => ({ organizationId: "org", userId: "user" }),
}));
const statuses: (ReconnectStatusState | null)[] = [];
await mock.module("./use-reconnect-toast", () => ({
  useReconnectToast: (status: ReconnectStatusState | null) => statuses.push(status),
}));
const hooks = await import("@/queries/calendar/mutations");
const idle = () => ({ isPending: false, error: null, reset: () => {}, mutate: () => {} });
const sync = mock((_id: string) => Promise.resolve());
const syncError = mock(() => {});
await mock.module("sonner", () => ({ toast: { error: syncError } }));
await mock.module("@/queries/calendar/mutations", () => ({
  ...hooks,
  useCalendarAction: idle,
  useConnectCalendars: idle,
  useUpdateCalendar: idle,
}));
const requests = await import("@/api/calendar/requests");
let settings: CalendarSettingsView;
await mock.module("@/api/calendar/requests", () => ({
  ...requests,
  getCalendarSettings: async () => settings,
  runCalendarAction: ({ data }: { data: { calendarEntityId: string } }) =>
    sync(data.calendarEntityId),
}));
const { QueryClient, QueryClientProvider } = await import("@tanstack/react-query");
const { TooltipProvider } = await import("@/components/ui/tooltip");
const { CalendarSettings } = await import("./calendar-settings");

test.each(["missing_scope", "lost", "restored"] as const)(
  "a reconnect result belongs to its account notice while access is %s",
  async (state) => {
    statuses.length = 0;
    settings = {
      providers: ["google"],
      detachedCalendars: [],
      accounts: [
        calendarAccount({
          credentialAccountId: "account",
          email: "owner@example.com",
          hasCalendarAccess: state !== "missing_scope",
          calendars: [
            calendarView({
              name: "Work",
              syncStatus: state === "lost" ? "reauth_required" : "active",
            }),
          ],
        }),
      ],
    };
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false, staleTime: Infinity } },
    });
    const ui = render(
      <QueryClientProvider client={client}>
        <TooltipProvider>
          <CalendarSettings link="connected" />
        </TooltipProvider>
      </QueryClientProvider>,
    );
    try {
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 0));
      });
      expect(statuses.at(-1)).toBe(state === "restored" ? "restored" : null);
      if (state === "restored")
        expect(ui.queryByRole("button", { name: "Reconnect Google" })).toBeNull();
      else expect(ui.getAllByRole("button", { name: "Reconnect Google" })).toHaveLength(1);
      if (state === "missing_scope")
        expect(
          ui.getByText(
            "This account was linked without calendar access. Reconnect to choose calendars.",
          ),
        ).toBeDefined();
      if (state === "lost")
        expect(
          ui.getByText(
            "Google still isn’t sharing these calendars. Reconnect and allow calendar access.",
          ),
        ).toBeDefined();
    } finally {
      ui.unmount();
      client.clear();
    }
  },
);

test.each(["calendar", "account"] as const)(
  "%s sync keeps its pending state and reports failure after another row action",
  async (kind) => {
    sync.mockClear();
    const calendars = [
      calendarView({ entityId: "work", name: "Work", syncStatus: "active" }),
      calendarView({ entityId: "home", name: "Home", syncStatus: "active" }),
      calendarView({ entityId: "paused", name: "Paused", syncStatus: "paused" }),
    ];
    settings = {
      providers: ["google"],
      detachedCalendars: [],
      accounts: [
        calendarAccount({ credentialAccountId: "account", email: "owner@example.com", calendars }),
      ],
    };
    const pending = Promise.withResolvers<void>();
    sync.mockImplementation(() => pending.promise);
    syncError.mockClear();
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false, staleTime: Infinity } },
    });
    const element = () => (
      <QueryClientProvider client={client}>
        <TooltipProvider>
          <CalendarSettings />
        </TooltipProvider>
      </QueryClientProvider>
    );
    const ui = render(element());
    try {
      await ui.findByRole("button", { name: "Actions for Work" });
      fireEvent.pointerDown(
        ui.getByRole("button", {
          name: kind === "calendar" ? "Actions for Work" : "More actions for owner@example.com",
        }),
        { button: 0, ctrlKey: false },
      );
      fireEvent.click(await ui.findByRole("menuitem", { name: "Sync now" }));
      await waitFor(() =>
        expect(sync.mock.calls.map(([id]) => id).sort()).toEqual(
          kind === "calendar" ? ["work"] : ["home", "work"],
        ),
      );
      await waitFor(() =>
        expect(ui.getByRole("button", { name: "Actions for Work" })).toHaveProperty(
          "disabled",
          kind === "calendar",
        ),
      );
      expect(ui.getByRole("button", { name: "Actions for Home" })).toHaveProperty(
        "disabled",
        false,
      );
      fireEvent.pointerDown(
        ui.getByRole("button", { name: "More actions for owner@example.com" }),
        { button: 0, ctrlKey: false },
      );
      expect(
        (await ui.findByRole("menuitem", { name: "Sync now" })).getAttribute("aria-disabled"),
      ).toBe(kind === "account" ? "true" : null);
      fireEvent.keyDown(ui.getByRole("menu"), { key: "Escape" });
      fireEvent.pointerDown(ui.getByRole("button", { name: "Actions for Home" }), {
        button: 0,
        ctrlKey: false,
      });
      fireEvent.click(await ui.findByRole("menuitem", { name: "Pause sync" }));
      pending.reject(new Error("offline"));
      await waitFor(() => expect(syncError).toHaveBeenCalledTimes(1));
    } finally {
      pending.resolve();
      ui.unmount();
      client.clear();
    }
  },
);
