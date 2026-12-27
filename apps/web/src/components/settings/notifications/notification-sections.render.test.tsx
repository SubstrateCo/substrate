import "@/components/test-support";
import { defaultAccountNotificationPreferences } from "@substrate/contracts/notifications/preferences";

import { expect, mock, test } from "bun:test";

const { fireEvent, render } = await import("@testing-library/react");
const media = await import("@/hooks/media/use-media-query");
await mock.module("@/hooks/media/use-media-query", () => ({
  ...media,
  useMinWidth: () => false,
}));
const { AlertAppearanceSettings, AlertSettings } = await import("./notification-sections");

test("editing a weekday while travelling keeps the saved schedule's time zone", () => {
  const timeZone =
    Intl.DateTimeFormat().resolvedOptions().timeZone === "Asia/Tokyo"
      ? "America/Toronto"
      : "Asia/Tokyo";
  const schedule = { days: [1, 2], start: 540, end: 1080, timeZone };
  const onChange = mock(() => {});
  const view = render(
    <AlertSettings
      preferences={{ ...defaultAccountNotificationPreferences, schedule }}
      pending={false}
      onChange={onChange}
    />,
  );
  fireEvent.click(view.getByRole("button", { name: "Wednesday" }));
  expect(onChange).toHaveBeenCalledWith({ schedule: { ...schedule, days: [1, 2, 3] } });
});

test("enabling a new alert schedule uses the local time zone", () => {
  const onChange = mock(() => {});
  const view = render(
    <AlertSettings
      preferences={defaultAccountNotificationPreferences}
      pending={false}
      onChange={onChange}
    />,
  );
  fireEvent.click(view.getByRole("switch", { name: "Schedule" }));
  expect(onChange).toHaveBeenCalledWith({
    schedule: {
      days: [1, 2, 3, 4, 5],
      start: 540,
      end: 1080,
      timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    },
  });
});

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
