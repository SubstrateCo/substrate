import "@/components/test-support";
import type { CalendarSettingsView, CalendarView } from "@substrate/contracts/calendar";

import { onlineManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";

import { calendarAccount, calendarView } from "@/lib/calendar/test-support";
import { calendarSettingsOptions } from "@/queries/calendar/options";
import { act, renderHook, waitFor } from "@testing-library/react";
import { expect, mock, test } from "bun:test";

let open: () => Promise<void | { ticket: string; url: string }>;
await mock.module("@/lib/integrations/google-link", () => ({
  startGoogleLink: () => open(),
}));
const requests = await import("@/api/calendar/requests");
let load: () => Promise<CalendarSettingsView>;
await mock.module("@/api/calendar/requests", () => ({
  ...requests,
  getCalendarSettings: () => load(),
}));
const { useCalendarConnection } = await import("./use-calendar-connection");

function settings(syncStatus: CalendarView["syncStatus"]): CalendarSettingsView {
  return {
    providers: ["google"],
    detachedCalendars: [],
    accounts: [
      calendarAccount({
        credentialAccountId: "a",
        calendars: [calendarView({ name: "Work", syncStatus })],
      }),
    ],
  };
}

function setup(outcome?: "connected") {
  const client = new QueryClient({
    defaultOptions: {
      queries: { retry: false, staleTime: Infinity },
      mutations: { retry: 2 },
    },
  });
  client.setQueryData(calendarSettingsOptions("org").queryKey, settings("active"));
  const hook = renderHook(() => useCalendarConnection("org", outcome), {
    wrapper: ({ children }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    ),
  });
  return {
    ...hook,
    client,
    close: () => {
      hook.unmount();
      client.clear();
    },
  };
}

test("a reconnect return cannot report success from the old cached account", async () => {
  const fresh = Promise.withResolvers<CalendarSettingsView>();
  load = () => fresh.promise;
  const hook = setup("connected");
  try {
    await waitFor(() => expect(hook.result.current.state.phase).toBe("refreshing"));
    await act(async () => fresh.resolve(settings("reauth_required")));
    await waitFor(() => expect(hook.result.current.state.phase).toBe("still_lost"));
  } finally {
    hook.close();
  }
});

test("a failed refresh cannot confirm access from retained cached data", async () => {
  load = () => Promise.reject(new Error("Offline"));
  const hook = setup("connected");
  try {
    await waitFor(() => expect(hook.result.current.state.phase).toBe("failed"));
  } finally {
    hook.close();
  }
});

test("cancel ignores a late browser result and an open failure can be retried", async () => {
  const browser = Promise.withResolvers<void>();
  open = () => browser.promise;
  load = () => Promise.resolve(settings("active"));
  const hook = setup();
  try {
    act(() => hook.result.current.start());
    expect(hook.result.current.state.phase).toBe("opening");
    act(() => hook.result.current.cancel());
    await act(async () => browser.resolve());
    expect(hook.result.current.state.phase).toBe("idle");
    open = () => Promise.reject(new Error("Browser unavailable"));
    await act(async () => hook.result.current.start());
    expect(hook.result.current.state.phase).toBe("failed");
    open = () => Promise.resolve();
    await act(async () => hook.result.current.start());
    expect(hook.result.current.state.phase).toBe("browser");
  } finally {
    hook.close();
  }
});

test("a superseded opening cannot change the latest attempt", async () => {
  const first = Promise.withResolvers<void>();
  const second = Promise.withResolvers<void>();
  open = () => first.promise;
  const hook = setup();
  try {
    await act(async () => hook.result.current.start());
    open = () => second.promise;
    await act(async () => hook.result.current.start());
    await act(async () => first.reject(new Error("Old browser failure")));
    expect(hook.result.current.state.phase).toBe("opening");
    await act(async () => second.resolve());
    expect(hook.result.current.state.phase).toBe("browser");
  } finally {
    hook.close();
  }
});

test("offline initiation fails once without replaying when connectivity returns", async () => {
  const initiate = mock(() => Promise.reject(new Error("Offline")));
  open = initiate;
  onlineManager.setOnline(false);
  const hook = setup();
  try {
    await act(async () => hook.result.current.start());
    expect(hook.result.current.state.phase).toBe("failed");
    expect(initiate).toHaveBeenCalledTimes(1);
    await act(async () => onlineManager.setOnline(true));
    expect(initiate).toHaveBeenCalledTimes(1);
  } finally {
    onlineManager.setOnline(true);
    hook.close();
  }
});

test("link credentials and provider errors stay out of the mutation cache", async () => {
  open = () => Promise.resolve({ ticket: "private-ticket", url: "private-url" });
  const hook = setup();
  try {
    await act(async () => hook.result.current.start());
    expect(hook.result.current.state.phase).toBe("browser");
    const success = hook.client.getMutationCache().getAll().at(-1);
    expect(success?.state.status).toBe("success");
    expect(success?.state.data).toBeUndefined();
    open = () => Promise.reject(new Error("private-provider-error"));
    await act(async () => hook.result.current.start());
    expect(hook.result.current.state.phase).toBe("failed");
    const failure = hook.client.getMutationCache().getAll().at(-1);
    expect(failure?.state.status).toBe("error");
    expect(failure?.state.error?.message).toBe("Google linking could not be started.");
    expect(failure?.state.failureReason?.message).toBe("Google linking could not be started.");
  } finally {
    hook.close();
  }
});
