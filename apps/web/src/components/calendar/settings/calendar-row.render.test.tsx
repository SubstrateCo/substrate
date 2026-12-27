import "@/components/test-support";
import type { CalendarSyncStatus } from "@substrate/contracts/calendar";

import type { CalendarAccountActions } from "./calendar-account-card";
import { CalendarRow } from "./calendar-row";
import { TooltipProvider } from "@/components/ui/tooltip";
import { calendarView } from "@/lib/calendar/test-support";
import { fireEvent, render, waitFor } from "@testing-library/react";
import { expect, mock, test } from "bun:test";

function setup(syncStatus: CalendarSyncStatus = "pending") {
  const onUpdate = mock(() => {});
  const onBackfill = mock(() => {});
  const actions: CalendarAccountActions = {
    onUpdate,
    onBackfill,
    onSync: () => {},
    onDisconnect: () => {},
    onAddCalendars: () => {},
    onRemoveAccount: () => {},
    onReconnectAccess: () => {},
    onCancelReconnect: () => {},
  };
  const calendar = calendarView({
    name: "Team",
    syncStatus,
    ...(syncStatus === "disconnected" && { credentialAccountId: null }),
    syncWindowStart: "2026-11-20T00:00:00.000Z",
  });
  const ui = render(
    <TooltipProvider>
      <ul>
        <CalendarRow
          calendar={calendar}
          now={Date.parse("2026-12-20T00:00:00.000Z")}
          pending={false}
          actions={actions}
        />
      </ul>
    </TooltipProvider>,
  );
  return { ui, calendar, onUpdate, onBackfill };
}

test("importing older events closes details and requests confirmation without inline switches", async () => {
  const { ui, calendar, onBackfill } = setup();
  try {
    expect(ui.queryByRole("switch")).toBeNull();
    expect(ui.queryByRole("checkbox")).toBeNull();
    fireEvent.click(ui.getByRole("button", { name: "Settings for Team" }));
    fireEvent.click(await ui.findByRole("button", { name: "Include the past year" }));
    expect(onBackfill).toHaveBeenCalledWith(calendar);
    await waitFor(() => expect(ui.queryByRole("dialog")).toBeNull());
  } finally {
    ui.unmount();
  }
});

test.each([
  ["pending", true, true],
  ["active", true, true],
  ["error", true, true],
  ["paused", true, false],
  ["reauth_required", true, false],
  ["disconnected", false, false],
] as const)(
  "calendar details show the sync window and backfill action permitted for %s",
  async (status, showsWindow, offersBackfill) => {
    const { ui } = setup(status);
    try {
      fireEvent.click(ui.getByRole("button", { name: "Settings for Team" }));
      await ui.findByRole("dialog");
      expect(ui.queryByText(/^Events since /) !== null).toBe(showsWindow);
      expect(ui.queryByRole("button", { name: "Include the past year" }) !== null).toBe(
        offersBackfill,
      );
    } finally {
      ui.unmount();
    }
  },
);
