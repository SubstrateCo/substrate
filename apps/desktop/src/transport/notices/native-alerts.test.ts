import { nativeAlerts, type AlertPreferences, type NativeAlert } from "./native-alerts.ts";
import { expect, test } from "bun:test";

test("pending and failed refreshes hide previews without enabling sound or flash", async () => {
  const pending = Promise.withResolvers<AlertPreferences>();
  const shown: NativeAlert[] = [];
  let read = async (): Promise<AlertPreferences> => ({
    preview: "full",
    sound: false,
    flash: "never",
  });
  const alerts = nativeAlerts({
    readPreferences: () => read(),
    show: (alert) => {
      shown.push(alert);
      return () => {};
    },
    now: () => 0,
  });
  await alerts.refreshPreferences(() => true);
  read = () => pending.promise;
  const refresh = alerts.refreshPreferences(() => true);
  expect(alerts.preview()).toBe("hidden");
  pending.reject(new Error("Offline"));
  await refresh;
  expect(alerts.preview()).toBe("hidden");
  alerts.display("item", new Set(["item"]), { title: "Notice", body: "" }, async () => {});
  expect(shown).toMatchObject([{ silent: true, flash: "never" }]);
});

test("an older permissive read cannot override a newer preference read failure", async () => {
  const older = Promise.withResolvers<AlertPreferences>();
  let read = () => older.promise;
  const alerts = nativeAlerts({
    readPreferences: () => read(),
    show: () => undefined,
    now: () => 0,
  });
  const pending = alerts.refreshPreferences(() => true);
  read = () => Promise.reject(new Error("Offline"));
  await alerts.refreshPreferences(() => true);
  older.resolve({ preview: "full", sound: true, flash: "idle" });
  await pending;
  expect(alerts.preview()).toBe("hidden");
});

test("a failed stale read cannot replace a newer successful preference change", async () => {
  const older = Promise.withResolvers<AlertPreferences>();
  let read = () => older.promise;
  const alerts = nativeAlerts({
    readPreferences: () => read(),
    show: () => undefined,
    now: () => 0,
  });
  const pending = alerts.refreshPreferences(() => true);
  read = async () => ({ preview: "full", sound: false, flash: "never" });
  await alerts.refreshPreferences(() => true);
  older.reject(new Error("Offline"));
  await pending;
  expect(alerts.preview()).toBe("full");
});
