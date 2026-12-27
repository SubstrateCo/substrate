import {
  defaultShortcuts,
  shortcutIds,
  type ShortcutId,
} from "@substrate/contracts/desktop/shortcuts";

import { defineAppHotkeys } from "@tanstack/react-hotkeys";

import { workspaceApps } from "@/components/workspace/apps/workspace-apps";

// SAFETY: Each rail app contributes its own shortcut name.
const navigationNames = Object.fromEntries(
  workspaceApps.map((app) => [app.shortcut, `Go to ${app.label}`]),
) as Record<(typeof workspaceApps)[number]["shortcut"], string>;
const names = {
  ...navigationNames,
  "app.notifications": "Go to Notifications",
  "search.open": "Search workspace",
} satisfies Record<ShortcutId, string>;

// SAFETY: Build every entry from its own default, in settings order.
export const appHotkeys = defineAppHotkeys(
  Object.fromEntries(
    shortcutIds.map((id) => [id, { hotkey: defaultShortcuts[id], meta: { name: names[id] } }]),
  ) as { [Id in ShortcutId]: { hotkey: (typeof defaultShortcuts)[Id]; meta: { name: string } } },
);

declare module "@tanstack/react-hotkeys" {
  interface Register {
    appHotkeys: typeof appHotkeys;
  }
}
