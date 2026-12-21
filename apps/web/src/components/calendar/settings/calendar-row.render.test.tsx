import "@/components/test-support";
import type { CalendarAccountActions } from "./calendar-account-card";
import { CalendarRow } from "./calendar-row";
import { TooltipProvider } from "@/components/ui/tooltip";
import { calendarView } from "@/lib/calendar/test-support";
import { fireEvent, render, waitFor } from "@testing-library/react";
import { expect, mock, test } from "bun:test";

function setup() {
  const onUpdate = mock(() => {});
  const onBackfill = mock(() => {});
  const actions: CalendarAccountActions = {
    onUpdate,
    onBackfill,
    onSync: () => {},
    onDisconnect: () => {},
    onReconnect: () => {},
    onAddCalendars: () => {},
    onRemoveAccount: () => {},
    onReconnectAccess: () => {},
    onCancelReconnect: () => {},
  };
  const calendar = calendarView({
    name: "Team",
    syncStatus: "pending",
    interactionsFrom: "2026-12-20T00:00:00.000Z",
    syncWindowStart: "2026-11-20T00:00:00.000Z",
    recordsInteractions: true,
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

test("contact recording can be changed from calendar details without switches in the list", async () => {
  const { ui, calendar, onUpdate } = setup();
  try {
    expect(ui.queryByRole("switch")).toBeNull();
    expect(ui.queryByRole("checkbox")).toBeNull();
    fireEvent.click(ui.getByRole("button", { name: "Settings for Team" }));
    const checkbox = await ui.findByRole("checkbox", { name: "Create contacts and interactions" });
    fireEvent.click(checkbox);
    expect(onUpdate).toHaveBeenCalledWith(calendar, { recordsInteractions: false });
  } finally {
    ui.unmount();
  }
});

test("importing older events closes details and requests confirmation", async () => {
  const { ui, calendar, onBackfill } = setup();
  try {
    fireEvent.click(ui.getByRole("button", { name: "Settings for Team" }));
    fireEvent.click(await ui.findByRole("button", { name: "Include the past year" }));
    expect(onBackfill).toHaveBeenCalledWith(calendar);
    await waitFor(() => expect(ui.queryByRole("dialog")).toBeNull());
  } finally {
    ui.unmount();
  }
});
