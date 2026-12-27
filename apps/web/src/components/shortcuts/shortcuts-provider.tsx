import type { DesktopSettingsAPI } from "@substrate/contracts/desktop/settings-ipc";

import { HotkeysProvider } from "@tanstack/react-hotkeys";
import { useQuery } from "@tanstack/react-query";

import type { ReactNode } from "react";

import { appHotkeys } from "@/components/shortcuts/app-hotkeys";
import { desktopSettingsBridge } from "@/lib/desktop/bridges";
import { customFromSaved, savedFromCustom } from "@/lib/shortcuts/saved-shortcuts";
import { useShortcutsUpdate } from "@/queries/desktop/mutations";
import { desktopShortcutsQueryOptions } from "@/queries/desktop/settings";

export function ShortcutsProvider({ children }: { children: ReactNode }) {
  const bridge = desktopSettingsBridge();
  if (!bridge) return <HotkeysProvider appHotkeys={appHotkeys}>{children}</HotkeysProvider>;
  return <SavedShortcutsProvider bridge={bridge}>{children}</SavedShortcutsProvider>;
}

function SavedShortcutsProvider({
  bridge,
  children,
}: {
  bridge: DesktopSettingsAPI;
  children: ReactNode;
}) {
  const saved = useQuery(desktopShortcutsQueryOptions(bridge));
  const save = useShortcutsUpdate(bridge);
  const custom = saved.data && customFromSaved(saved.data);
  return (
    <HotkeysProvider
      appHotkeys={appHotkeys}
      customHotkeys={custom}
      onCustomHotkeysChange={(next) => {
        if (saved.data === undefined) return;
        save.mutate(savedFromCustom(next));
      }}
    >
      {children}
    </HotkeysProvider>
  );
}
