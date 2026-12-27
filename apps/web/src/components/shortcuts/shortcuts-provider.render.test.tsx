import "@/components/test-support";
import { defaultShortcuts } from "@substrate/contracts/desktop/shortcuts";

import { useCustomHotkeys } from "@tanstack/react-hotkeys";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

import { cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import { afterEach, expect, mock, test } from "bun:test";

const { ShortcutsProvider } = await import("./shortcuts-provider");
const { KeyboardShortcutsSettings } =
  await import("../settings/preferences/keyboard-shortcuts-settings");
const { TooltipProvider } = await import("@/components/ui/tooltip");
const { Button } = await import("@/components/ui/button");
function ProgrammaticEdit() {
  const { setCustomHotkey } = useCustomHotkeys();
  return <Button onClick={() => setCustomHotkey("search.open", "Mod+P")}>Edit shortcut</Button>;
}
afterEach(() => {
  cleanup();
  Reflect.deleteProperty(window, "substrateDesktopSettings");
});

test("unread shortcuts cannot be saved and retry preserves other custom bindings", async () => {
  let fail = true;
  const bridge = {
    getShortcuts: async () => {
      if (fail) throw new Error("read failed");
      return { ...defaultShortcuts, "app.tasks": ["G", "K"] };
    },
    setShortcuts: mock(async (value: typeof defaultShortcuts) => value),
  };
  Object.defineProperty(window, "substrateDesktopSettings", { configurable: true, value: bridge });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const view = render(
    <QueryClientProvider client={client}>
      <TooltipProvider>
        <ShortcutsProvider>
          <KeyboardShortcutsSettings />
          <ProgrammaticEdit />
        </ShortcutsProvider>
      </TooltipProvider>
    </QueryClientProvider>,
  );
  await waitFor(() => expect(view.getByRole("button", { name: "Try again" })).toBeDefined());
  for (const button of view.getAllByRole("button", { name: /^Change / }))
    expect(button.hasAttribute("disabled")).toBe(true);
  fireEvent.click(view.getByRole("button", { name: "Edit shortcut" }));
  expect(bridge.setShortcuts).not.toHaveBeenCalled();
  fail = false;
  fireEvent.click(view.getByRole("button", { name: "Try again" }));
  await waitFor(() =>
    expect(view.getAllByRole("button", { name: /^Change / })[0]!.hasAttribute("disabled")).toBe(
      false,
    ),
  );
  fireEvent.click(view.getByRole("button", { name: "Edit shortcut" }));
  await waitFor(() => expect(bridge.setShortcuts).toHaveBeenCalledTimes(1));
  expect(bridge.setShortcuts.mock.calls[0]![0]).toMatchObject({
    "app.tasks": ["G", "K"],
    "search.open": "Mod+P",
  });
  client.clear();
});
