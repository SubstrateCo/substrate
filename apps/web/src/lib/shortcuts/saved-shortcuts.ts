import {
  defaultShortcuts,
  shortcutIds,
  type ShortcutSettings,
} from "@substrate/contracts/desktop/shortcuts";

import type { CustomHotkeys, Hotkey } from "@tanstack/react-hotkeys";
import { deepEqual } from "@tanstack/react-router";

export function customFromSaved(saved: ShortcutSettings): CustomHotkeys {
  const custom: CustomHotkeys = {};
  for (const id of shortcutIds) {
    if (deepEqual(saved[id], defaultShortcuts[id])) continue;
    // SAFETY: the provider ignores entries that are not valid hotkeys.
    custom[id] = saved[id] as Hotkey;
  }
  return custom;
}

export function savedFromCustom(custom: CustomHotkeys): ShortcutSettings {
  // SAFETY: the loop below sets every shortcut ID.
  const saved = {} as ShortcutSettings;
  for (const id of shortcutIds) saved[id] = custom[id] ?? defaultShortcuts[id];
  return saved;
}
