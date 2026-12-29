import "@/components/test-support";
import type { DesktopUpdateStatus } from "@substrate/contracts/desktop/updates-ipc";

import { QueryClient, QueryClientProvider, onlineManager } from "@tanstack/react-query";

import { useDesktopUpdateCommand } from "./mutations";
import { act, renderHook } from "@testing-library/react";
import { expect, mock, test } from "bun:test";

test("restart now reaches the native updater without waiting for renderer reconnect", async () => {
  const client = new QueryClient();
  const wasOnline = onlineManager.isOnline();
  onlineManager.setOnline(false);
  const get = async (): Promise<DesktopUpdateStatus> => ({
    appVersion: "1",
    install: "automatic",
    state: { status: "ready", version: "2" },
  });
  const bridge = {
    get,
    getReleaseNotes: async () => null,
    checkForUpdates: get,
    installNow: mock(async () => {}),
    openDownloadPage: async () => {},
    onChange: () => () => {},
  };
  const view = renderHook(() => useDesktopUpdateCommand(bridge), {
    wrapper: ({ children }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    ),
  });
  try {
    await act(async () => view.result.current.run("install"));
    expect(bridge.installNow).toHaveBeenCalledTimes(1);
    expect(client.isMutating()).toBe(0);
  } finally {
    view.unmount();
    client.clear();
    onlineManager.setOnline(wasOnline);
  }
});
