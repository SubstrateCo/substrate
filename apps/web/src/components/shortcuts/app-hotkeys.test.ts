import { appHotkeys } from "./app-hotkeys";
import { expect, test } from "bun:test";

test("Contacts registers G C as its default navigation shortcut", () => {
  expect(appHotkeys["app.contacts"]).toMatchObject({
    hotkey: ["G", "C"],
    meta: { name: "Go to Contacts" },
  });
});

test("Interfaces registers G U as its default navigation shortcut", () => {
  expect(appHotkeys["app.interfaces"]).toMatchObject({
    hotkey: ["G", "U"],
    meta: { name: "Go to Interfaces" },
  });
});
