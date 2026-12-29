import "@/components/test-support";
import type {
  LocalDeviceAPI,
  LocalDeviceStatus,
} from "@substrate/contracts/desktop/local-device-ipc";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

import { act, cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import { afterEach, expect, mock, test } from "bun:test";

const { ReconnectLocalDevice } = await import("./local-device-settings");
const original = Object.getOwnPropertyDescriptor(window, "substrateLocalDevice");
afterEach(() => {
  cleanup();
  if (original) Object.defineProperty(window, "substrateLocalDevice", original);
  else Reflect.deleteProperty(window, "substrateLocalDevice");
});

test("legacy users reconnect their agents with one action and the notice clears after pairing", async () => {
  const status: LocalDeviceStatus = {
    mode: "bundled_local",
    state: "needs_reconnect",
    ownership: "none",
    deviceId: null,
    endpoint: null,
    bootstrapToken: null,
    backgroundPersistence: false,
    legacyInstallationId: "60f631dc-1e43-449b-a615-1f0765135a96",
    error: null,
  };
  const reconnect = mock(async (_options?: { adoptAgents?: boolean }) => ({
    ...status,
    state: "running" as const,
    ownership: "bundled" as const,
    legacyInstallationId: null,
    deviceId: "6c55daf4-e2eb-4644-8be7-6cb3bbca84fd",
    endpoint: "http://127.0.0.1:43121",
    bootstrapToken: "x".repeat(43),
  }));
  const bridge: Pick<LocalDeviceAPI, "getStatus" | "reconnect" | "onStatusChange"> = {
    getStatus: async () => status,
    reconnect,
    onStatusChange: () => () => {},
  };
  Object.defineProperty(window, "substrateLocalDevice", { configurable: true, value: bridge });
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: Infinity } },
  });
  const view = render(
    <QueryClientProvider client={client}>
      <ReconnectLocalDevice userId="user" />
    </QueryClientProvider>,
  );
  await waitFor(() =>
    expect(view.getByRole("button", { name: "Reconnect this device" })).toBeDefined(),
  );
  await act(async () => {
    fireEvent.click(view.getByRole("button", { name: "Reconnect this device" }));
  });
  expect(reconnect).toHaveBeenCalledWith({ adoptAgents: true });
  await waitFor(() =>
    expect(view.queryByRole("button", { name: "Reconnect this device" })).toBeNull(),
  );
  client.clear();
});
