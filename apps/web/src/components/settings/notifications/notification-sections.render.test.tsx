import "@/components/test-support";
import { defaultAccountNotificationPreferences } from "@substrate/contracts/notifications/preferences";

import { expect, mock, test } from "bun:test";

const { fireEvent, render } = await import("@testing-library/react");
const media = await import("@/hooks/media/use-media-query");
await mock.module("@/hooks/media/use-media-query", () => ({
  ...media,
  useMinWidth: () => false,
}));
const { AlertAppearanceSettings } = await import("./notification-sections");

test("a phone browser can change its account's desktop taskbar preference", () => {
  const onChange = mock(() => {});
  const view = render(
    <AlertAppearanceSettings
      preferences={defaultAccountNotificationPreferences}
      pending={false}
      onChange={onChange}
    />,
  );
  fireEvent.click(view.getByRole("combobox", { name: "Flash taskbar" }));
  fireEvent.click(view.getByRole("option", { name: "Never" }));
  expect(onChange).toHaveBeenCalledWith({ flash: "never" });
});
