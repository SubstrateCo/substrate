import { handleBridge } from "@substrate/contracts/desktop/ipc";
import { channel, methods } from "@substrate/contracts/desktop/settings-ipc";
import { defaultShortcuts } from "@substrate/contracts/desktop/shortcuts";

import { createUserSettingsStore } from "./user-settings-store.ts";
import { afterEach, expect, test } from "bun:test";
import { rejects } from "node:assert/strict";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const directories: string[] = [];
function file() {
  const directory = mkdtempSync(join(tmpdir(), "user-settings-"));
  directories.push(directory);
  return join(directory, "user-settings.json");
}
const saved = (path: string) => JSON.parse(readFileSync(path, "utf8"));
for (const failure of ["write", "rename"] as const) {
  test(`a failed ${failure} does not leak shortcut or dictation changes into later saves`, () => {
    const path = file();
    const store = createUserSettingsStore(path);
    const blocked = failure === "write" ? `${path}.${process.pid}.tmp` : path;
    if (failure === "rename") rmSync(path);
    mkdirSync(blocked);
    expect(() => store.setShortcuts({ ...defaultShortcuts, "search.open": "Mod+P" })).toThrow();
    expect(store.shortcuts()).toEqual(defaultShortcuts);
    expect(() => store.setDictationEnabled(false)).toThrow();
    expect(store.dictationEnabled()).toBeUndefined();
    rmSync(blocked, { recursive: true });
    store.setShortcuts({ ...defaultShortcuts, "app.tasks": ["G", "K"] });
    expect(saved(path).shortcuts["search.open"]).toEqual(defaultShortcuts["search.open"]);
    expect(saved(path).dictationEnabled).toBeUndefined();
  });
}

test("dictation defaults to installation detection and preserves a local opt-out", () => {
  const path = file();
  const store = createUserSettingsStore(path);
  expect(store.dictationEnabled()).toBeUndefined();
  store.setDictationEnabled(false);
  const reopened = createUserSettingsStore(path);
  expect(reopened.dictationEnabled()).toBe(false);
  reopened.setShortcuts(defaultShortcuts);
  expect(createUserSettingsStore(path).dictationEnabled()).toBe(false);
});
afterEach(() => {
  for (const directory of directories.splice(0))
    rmSync(directory, { recursive: true, force: true });
});

test("a missing file is created with the default shortcuts", () => {
  const path = file();
  const store = createUserSettingsStore(path);
  expect(store.shortcuts()).toEqual(defaultShortcuts);
  expect(saved(path)).toEqual({ shortcuts: defaultShortcuts });
});

test("a file without shortcuts gets the defaults and keeps its other keys", () => {
  const path = file();
  writeFileSync(path, JSON.stringify({ other: { kept: true } }));
  createUserSettingsStore(path);
  expect(saved(path)).toEqual({ other: { kept: true }, shortcuts: defaultShortcuts });
});

test("missing or invalid shortcuts get their defaults and valid ones stay", () => {
  const path = file();
  writeFileSync(
    path,
    JSON.stringify({
      shortcuts: { "app.messages": ["G", "D"], "search.open": 42, "app.tasks": [] },
    }),
  );
  const store = createUserSettingsStore(path);
  expect(store.shortcuts()).toEqual({ ...defaultShortcuts, "app.messages": ["G", "D"] });
  expect(saved(path).shortcuts).toEqual(store.shortcuts());
});

test("a complete file is not rewritten", () => {
  const path = file();
  const text = JSON.stringify({ shortcuts: { ...defaultShortcuts, "search.open": "Mod+P" } });
  writeFileSync(path, text);
  expect(createUserSettingsStore(path).shortcuts()["search.open"]).toBe("Mod+P");
  expect(readFileSync(path, "utf8")).toBe(text);
});

test("a file that is not JSON is used as defaults and left alone until a save", () => {
  const path = file();
  writeFileSync(path, "{broken");
  const store = createUserSettingsStore(path);
  expect(store.shortcuts()).toEqual(defaultShortcuts);
  expect(readFileSync(path, "utf8")).toBe("{broken");
  store.setShortcuts({ ...defaultShortcuts, "app.messages": "Mod+1" });
  expect(saved(path).shortcuts["app.messages"]).toBe("Mod+1");
});

test("a saved change survives a restart and leaves no temporary file", () => {
  const path = file();
  const store = createUserSettingsStore(path);
  store.setShortcuts({ ...defaultShortcuts, "app.tasks": ["G", "K"] });
  expect(createUserSettingsStore(path).shortcuts()["app.tasks"]).toEqual(["G", "K"]);
  expect(readdirSync(join(path, ".."))).toEqual(["user-settings.json"]);
});

test("a saved file missing only app.interfaces backfills its default while keeping existing shortcuts", () => {
  const path = file();
  const { "app.interfaces": _interfaces, ...legacyShortcuts } = defaultShortcuts;
  writeFileSync(
    path,
    JSON.stringify({ shortcuts: { ...legacyShortcuts, "app.messages": ["G", "D"] } }),
  );
  const store = createUserSettingsStore(path);
  expect(store.shortcuts()).toEqual({ ...defaultShortcuts, "app.messages": ["G", "D"] });
  expect(store.shortcuts()["app.interfaces"]).toEqual(["G", "U"]);
  expect(saved(path).shortcuts).toEqual(store.shortcuts());
});

test("incomplete shortcuts from IPC leave saved shortcuts unchanged", async () => {
  const path = file();
  const store = createUserSettingsStore(path);
  const shortcuts = { ...defaultShortcuts, "app.tasks": ["G", "K"] };
  store.setShortcuts(shortcuts);
  const text = readFileSync(path, "utf8");
  const dispatch = handleBridge(
    channel,
    { setShortcuts: methods.setShortcuts },
    { setShortcuts: (value) => store.setShortcuts(value) },
  );
  await rejects(dispatch("setShortcuts", { "app.tasks": "T" }), Error);
  expect(store.shortcuts()).toEqual(shortcuts);
  expect(readFileSync(path, "utf8")).toBe(text);
  expect(createUserSettingsStore(path).shortcuts()).toEqual(shortcuts);
});
