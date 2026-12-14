import "@/components/test-support";
import type { CalendarSettingsView } from "@substrate/contracts/calendar";

import type { ReconnectStatusState } from "./use-reconnect-toast";
import { calendarAccount, calendarView } from "@/lib/calendar/test-support";
import { act, render } from "@testing-library/react";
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
await mock.module("@/queries/calendar/mutations", () => ({
  ...hooks,
  useCalendarAction: idle,
  useConnectCalendars: idle,
  useSyncCalendars: idle,
  useUpdateCalendar: idle,
}));
const requests = await import("@/api/calendar/requests");
let settings: CalendarSettingsView;
await mock.module("@/api/calendar/requests", () => ({
  ...requests,
  getCalendarSettings: async () => settings,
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
            "Google still isn’t sharing these calendars. Reconnect with this account and allow access to your calendars.",
          ),
        ).toBeDefined();
    } finally {
      ui.unmount();
      client.clear();
    }
  },
);
