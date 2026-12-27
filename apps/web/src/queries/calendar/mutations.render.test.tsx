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

test.each([
  { kind: "calendar", calendarEntityId: "work" },
  { kind: "account", accountId: "account", calendarEntityIds: ["work", "home"] },
] satisfies CalendarSyncTarget[])("syncing $kind sends one action per calendar", async (target) => {
  run.mockClear();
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
      await hook.result.current.mutateAsync(target);
    });
    const ids = target.kind === "calendar" ? ["work"] : ["work", "home"];
    expect(run.mock.calls).toEqual(
      ids.map((calendarEntityId) => [
        {
          data: { organizationId: "org", calendarEntityId, action: "sync" },
        },
      ]),
    );
    expect(client.getQueryState(key)?.isInvalidated).toBe(true);
    expect(client.getQueryState(otherKey)?.isInvalidated).toBe(false);
  } finally {
    hook.unmount();
    client.clear();
  }
});

test("an account sync still requests the other calendars and invalidates after a failure", async () => {
  run.mockClear();
  const error = new Error("Access lost");
  run.mockRejectedValueOnce(error);
  const client = new QueryClient();
  const key = queryKeys.calendar("org");
  client.setQueryData(key, {});
  const hook = renderHook(() => useSyncCalendars("org"), {
    wrapper: ({ children }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    ),
  });
  try {
    await act(async () => {
      const failure = await hook.result.current
        .mutateAsync({
          kind: "account",
          accountId: "account",
          calendarEntityIds: ["work", "home"],
        })
        .catch((cause: unknown) => cause);
      expect(failure).toBe(error);
    });
    expect(run.mock.calls).toEqual(
      ["work", "home"].map((calendarEntityId) => [
        {
          data: { organizationId: "org", calendarEntityId, action: "sync" },
        },
      ]),
    );
    expect(client.getQueryState(key)?.isInvalidated).toBe(true);
  } finally {
    hook.unmount();
    client.clear();
  }
});
