import "@/components/test-support";
import { CalendarAccountCard, type CalendarAccountActions } from "./calendar-account-card";
import { TooltipProvider } from "@/components/ui/tooltip";
import { calendarAccount, calendarView } from "@/lib/calendar/test-support";
import { render } from "@testing-library/react";
import { expect, test } from "bun:test";

const actions: CalendarAccountActions = {
  onUpdate: () => {},
  onSync: () => {},
  onBackfill: () => {},
  onDisconnect: () => {},
  onReconnect: () => {},
  onAddCalendars: () => {},
  onRemoveAccount: () => {},
  onReconnectAccess: () => {},
  onCancelReconnect: () => {},
};

test.each([
  ["idle", "Google stopped sharing these calendars. Reconnect to resume sync."],
  ["opening", "Google stopped sharing these calendars. Reconnect to resume sync."],
  ["browser", "Allow calendar access in your browser, then return here."],
  ["failed", "Google didn’t finish connecting. Try again."],
  [
    "still_lost",
    "Google still isn’t sharing these calendars. Reconnect and allow calendar access.",
  ],
] as const)("the %s phase alone controls reconnect feedback", (phase, message) => {
  const ui = render(
    <TooltipProvider>
      <CalendarAccountCard
        account={calendarAccount({
          credentialAccountId: "account",
          calendars: [calendarView({ name: "Work", syncStatus: "reauth_required" })],
        })}
        now={Date.now()}
        pendingCalendarId={null}
        syncingAccount={false}
        connectionPhase={phase}
        actions={actions}
      />
    </TooltipProvider>,
  );
  try {
    expect(ui.getByText(message)).toBeDefined();
    const reconnect = ui.getByRole("button", {
      name: phase === "browser" ? "Open browser again" : "Reconnect Google",
    });
    expect(reconnect).toHaveProperty("disabled", phase === "opening");
    expect(ui.queryByRole("button", { name: "Cancel" }) !== null).toBe(phase === "browser");
  } finally {
    ui.unmount();
  }
});
