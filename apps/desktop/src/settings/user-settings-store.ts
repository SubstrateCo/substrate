import {
  fillShortcuts,
  savedShortcuts,
  shortcutSettings,
  type ShortcutSettings,
} from "@substrate/contracts/desktop/shortcuts";

import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { z } from "zod";

const settingsFile = z.looseObject({
  shortcuts: savedShortcuts,
  dictationEnabled: z.boolean().optional().catch(undefined),
});

function read(path: string) {
  let text: string;
  try {
    text = readFileSync(path, "utf8");
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT")
      return settingsFile.parse({});
    throw error;
  }
  try {
    return settingsFile.parse(JSON.parse(text));
  } catch {
    return undefined;
  }
}

export function createUserSettingsStore(path: string) {
  let file = read(path);
  const loaded = fillShortcuts(file?.shortcuts ?? {});
  let shortcuts = loaded.shortcuts;

  function write() {
    file = { ...file, shortcuts };
    mkdirSync(dirname(path), { recursive: true });
    const temporary = `${path}.${process.pid}.tmp`;
    writeFileSync(temporary, `${JSON.stringify(file, null, 2)}\n`, { mode: 0o600 });
    renameSync(temporary, path);
  }

  if (file && loaded.filled) write();
  return {
    dictationEnabled: () => file?.dictationEnabled,
    setDictationEnabled(this: void, value: boolean) {
      file = { ...file, shortcuts, dictationEnabled: z.boolean().parse(value) };
      write();
    },
    shortcuts: (): ShortcutSettings => shortcuts,
    setShortcuts(value: ShortcutSettings) {
      shortcuts = shortcutSettings.parse(value);
      write();
      return shortcuts;
    },
  };
}
