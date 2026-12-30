import { meetingDiagnosticPrefix } from "@substrate/contracts/meetings";

import type { DiagnosticLog } from "@substrate/agent-daemon-client/diagnostic-log";
import { observeMeetingDiagnostics } from "./diagnostics.ts";
import { expect, test } from "bun:test";
import { EventEmitter } from "node:events";

function fixture() {
  const contents = Object.assign(new EventEmitter(), { id: 42, mainFrame: {} });
  const window = Object.assign(new EventEmitter(), { webContents: contents });
  const entries: Parameters<DiagnosticLog>[] = [];
  const log: DiagnosticLog = (...entry) => {
    entries.push(entry);
  };
  observeMeetingDiagnostics(window, "meeting", log);
  function message(data: Record<string, string | number | boolean>, frame = contents.mainFrame) {
    contents.emit("console-message", {
      message: meetingDiagnosticPrefix + JSON.stringify(data),
      frame,
    });
  }
  return { contents, window, entries, message };
}

test("meeting logs correlate handoff results without retaining private renderer fields", () => {
  const f = fixture();
  f.message({
    event: "join-failed",
    callId: "00000000-0000-4000-8000-000000000001",
    failure: "api",
    status: 503,
    focused: false,
    visibility: "hidden",
    callerName: "Private caller",
    message: "Private error with a token",
    sdp: "Private media data",
  });
  expect(f.entries).toEqual([
    [
      "join-failed",
      {
        callId: "00000000-0000-4000-8000-000000000001",
        failure: "api",
        status: 503,
        focused: false,
        visibility: "hidden",
        surface: "meeting",
        rendererId: 42,
      },
    ],
  ]);
});

test("untrusted frames, arbitrary text and oversized console messages are not meeting diagnostics", () => {
  const f = fixture();
  f.message({ event: "join-started" }, {});
  f.message({ event: "private event" });
  f.message({ event: "join-started", callId: "private value" });
  f.message({ event: "join-started", content: "x".repeat(2_048) });
  for (const message of ["ordinary console output", meetingDiagnosticPrefix + "{"])
    f.contents.emit("console-message", { message, frame: f.contents.mainFrame });
  expect(f.entries).toEqual([]);
});

test("native focus and closure events identify which window received the user's input", () => {
  const f = fixture();
  f.window.emit("focus");
  f.window.emit("blur");
  f.window.emit("closed");
  expect(f.entries).toEqual([
    ["window-focus", { surface: "meeting", rendererId: 42 }],
    ["window-blur", { surface: "meeting", rendererId: 42 }],
    ["window-closed", { surface: "meeting", rendererId: 42 }],
  ]);
});
