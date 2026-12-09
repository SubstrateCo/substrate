import { observeWindowDiagnostics } from "./window-diagnostics.ts";
import { expect, test } from "bun:test";
import { EventEmitter } from "node:events";

function fixture() {
  const window = Object.assign(new EventEmitter(), { id: 7, webContents: new EventEmitter() });
  const entries: { event: string; fields: Record<string, string | number | boolean | null> }[] = [];
  let clock = 100;
  observeWindowDiagnostics(
    window,
    (event, fields) => entries.push({ event, fields: fields ?? {} }),
    () => clock,
  );
  return {
    window,
    entries,
    advance: (ms: number) => {
      clock += ms;
    },
  };
}

test("startup diagnostics write four milestone events per window, not on reload", () => {
  const { window, entries, advance } = fixture();
  advance(20);
  window.webContents.emit("dom-ready");
  advance(30);
  window.emit("ready-to-show");
  advance(10);
  window.webContents.emit("did-finish-load");
  window.webContents.emit("dom-ready");
  window.emit("ready-to-show");
  window.webContents.emit("did-finish-load");
  expect(entries).toEqual([
    { event: "window-created", fields: { windowId: 7, msSinceStart: 100 } },
    { event: "dom-ready", fields: { windowId: 7, msSinceStart: 120 } },
    { event: "window-ready", fields: { windowId: 7, msSinceStart: 150 } },
    { event: "page-loaded", fields: { windowId: 7, msSinceStart: 160 } },
  ]);
});

test("failed navigation logs only a main-frame error code, never URLs or error text", () => {
  const { window, entries } = fixture();
  window.webContents.emit("did-fail-load", {}, -3, "cancelled", "https://private/token", true);
  window.webContents.emit(
    "did-fail-load",
    {},
    -105,
    "private error",
    "https://private/token",
    false,
  );
  window.webContents.emit(
    "did-fail-load",
    {},
    -105,
    "private error",
    "https://private/token",
    true,
  );
  expect(entries.slice(1)).toEqual([
    { event: "page-load-failed", fields: { windowId: 7, msSinceStart: 100, code: -105 } },
  ]);
});

test("a stall records one stall and recovery; renderer termination records the cause", () => {
  const { window, entries } = fixture();
  window.emit("responsive");
  window.emit("unresponsive");
  window.emit("unresponsive");
  window.emit("responsive");
  window.emit("unresponsive");
  window.emit("responsive");
  window.webContents.emit("render-process-gone", {}, { reason: "oom", exitCode: 9 });
  expect(entries.slice(1)).toEqual([
    { event: "window-unresponsive", fields: { windowId: 7, msSinceStart: 100 } },
    { event: "window-responsive", fields: { windowId: 7, msSinceStart: 100 } },
    {
      event: "renderer-gone",
      fields: { windowId: 7, msSinceStart: 100, reason: "oom", exitCode: 9 },
    },
  ]);
});
