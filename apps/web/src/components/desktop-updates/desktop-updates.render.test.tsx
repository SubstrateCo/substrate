import type { DesktopUpdateStatus } from "@substrate/contracts/desktop/updates-ipc";

import { appProviders } from "@/components/test-support";
import { cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import { afterEach, expect, mock, test } from "bun:test";

const { DesktopUpdateSettings, DesktopUpdateRecovery } = await import("./desktop-updates");
afterEach(() => {
  cleanup();
  Reflect.deleteProperty(window, "substrateUpdates");
});

test("update recovery retries a rejected IPC read and keeps cached controls on a failed reread", async () => {
  const status: DesktopUpdateStatus = {
    appVersion: "1.0.0",
    install: "automatic",
    state: { status: "ready", version: "2.0.0" },
  };
  let fail = true;
  const bridge = {
    get: async () => {
      if (fail) throw new Error("IPC failed");
      return status;
    },
    onChange: () => () => {},
    installNow: mock(async () => {}),
  };
  Object.defineProperty(window, "substrateUpdates", { configurable: true, value: bridge });
  const { Providers, client } = await appProviders();
  const view = render(
    <Providers>
      <DesktopUpdateRecovery>{null}</DesktopUpdateRecovery>
    </Providers>,
  );
  await waitFor(() => expect(view.getByRole("button", { name: "Try again" })).toBeDefined());
  fail = false;
  fireEvent.click(view.getByRole("button", { name: "Try again" }));
  await waitFor(() =>
    expect(view.getByRole("button", { name: "Restart to update" })).toBeDefined(),
  );
  view.unmount();
  fail = true;
  const settings = render(
    <Providers>
      <DesktopUpdateSettings />
    </Providers>,
  );
  await waitFor(() => expect(settings.getByRole("button", { name: "Try again" })).toBeDefined());
  fireEvent.click(settings.getByRole("button", { name: "Restart to update" }));
  await waitFor(() => expect(bridge.installNow).toHaveBeenCalledTimes(1));
  client.clear();
});
