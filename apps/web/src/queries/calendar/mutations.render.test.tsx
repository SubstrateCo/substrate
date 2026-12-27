import "@/components/test-support";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

import { queryKeys } from "../keys";
import type { CalendarSyncTarget } from "./mutations";
import { act, renderHook } from "@testing-library/react";
import { expect, mock, test } from "bun:test";

const requests = await import("@/api/calendar/requests");
const run = mock(async (_input: { data: { calendarEntityId: string } }) => {});
await mock.module("@/api/calendar/requests", () => ({
  ...requests,
  runCalendarAction: run,
}));
const { useSyncCalendars } = await import("./mutations");

const account = {
  kind: "account",
  accountId: "account",
  calendarEntityIds: ["work", "home"],
} satisfies CalendarSyncTarget;

test.each([
  { target: { kind: "calendar", calendarEntityId: "work" }, failure: null },
  { target: account, failure: null },
  { target: account, failure: new Error("Access lost") },
] satisfies { target: CalendarSyncTarget; failure: Error | null }[])(
  "sync %j requests every calendar and invalidates only the current workspace",
  async ({ target, failure }) => {
    run.mockClear();
    if (failure) run.mockRejectedValueOnce(failure);
    const client = new QueryClient();
    const key = queryKeys.calendar("org");
    const otherKey = queryKeys.calendar("other");
    client.setQueryData(key, {});
    client.setQueryData(otherKey, {});
    const hook = renderHook(() => useSyncCalendars("org"), {
      wrapper: ({ children }) => (
        <QueryClientProvider client={client}>{children}</QueryClientProvider>
      ),
    });
    try {
      await act(async () => {
        const request = hook.result.current.mutateAsync(target);
        if (failure) expect(await request.catch((cause: unknown) => cause)).toBe(failure);
        else await request;
      });
      const ids = target.kind === "calendar" ? ["work"] : ["work", "home"];
      expect(run).toHaveBeenCalledTimes(ids.length);
      for (const calendarEntityId of ids)
        expect(run).toHaveBeenCalledWith({
          data: { organizationId: "org", calendarEntityId, action: "sync" },
        });
      expect(client.getQueryState(key)?.isInvalidated).toBe(true);
      expect(client.getQueryState(otherKey)?.isInvalidated).toBe(false);
    } finally {
      hook.unmount();
      client.clear();
    }
  },
);
