import type { MeetingReminderSettings } from "@substrate/contracts/desktop/screen-notifications-ipc";
import type { DesktopSettingsAPI } from "@substrate/contracts/desktop/settings-ipc";
import type { ShortcutSettings } from "@substrate/contracts/desktop/shortcuts";
import type {
  DesktopUpdatesAPI,
  DesktopUpdateStatus,
} from "@substrate/contracts/desktop/updates-ipc";

import { useIsMutating, useMutation } from "@tanstack/react-query";

import { useQueryDataMutation } from "../invalidation";
import { queryKeys } from "../keys";

export type DesktopUpdateCommand = "check" | "install" | "download";

const updateCommandKey = ["desktop", "updates", "command"] as const;

export function useDesktopUpdateCommand(bridge: DesktopUpdatesAPI) {
  const pending = useIsMutating({ mutationKey: updateCommandKey, exact: true }) > 0;
  const command = useMutation({
    mutationKey: updateCommandKey,
    meta: { errorMessage: "We couldn’t finish the update. Try again." },
    mutationFn: async (kind: DesktopUpdateCommand): Promise<DesktopUpdateStatus | void> => {
      if (kind === "install") {
        // Main asks every workspace window to prepare before it stops services.
        return bridge.installNow();
      }
      if (kind === "download") return bridge.openDownloadPage();
      return bridge.checkForUpdates();
    },
  });
  return { pending, run: command.mutate };
}

export function useDesktopSettingsUpdate(bridge: DesktopSettingsAPI) {
  return useQueryDataMutation(
    queryKeys.desktopSettings,
    (enabled: boolean) => bridge.setLaunchAtLogin(enabled),
    { errorMessage: "We couldn’t change this setting. Try again." },
  );
}

export function useShortcutsUpdate(bridge: DesktopSettingsAPI | undefined) {
  return useQueryDataMutation(
    queryKeys.desktopShortcuts,
    (shortcuts: ShortcutSettings) => {
      if (!bridge) throw new Error("Shortcuts are saved only in the desktop app.");
      return bridge.setShortcuts(shortcuts);
    },
    { errorMessage: "We couldn’t save your shortcut. It works until Substrate restarts." },
  );
}

export function useMeetingRemindersUpdate(bridge: DesktopSettingsAPI) {
  return useQueryDataMutation(
    queryKeys.desktopSettings,
    (settings: MeetingReminderSettings) => bridge.setMeetingReminders(settings),
    { errorMessage: "We couldn’t change this setting. Try again." },
  );
}
