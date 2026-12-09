import type { DiagnosticLog } from "./diagnostic-log.ts";
import type { Event } from "electron";

type DiagnosticWindow = {
  id: number;
  once(event: "ready-to-show" | "unresponsive" | "responsive", listener: () => void): void;
  webContents: {
    once(event: "dom-ready" | "did-finish-load", listener: () => void): void;
    on(
      event: "did-fail-load",
      listener: (
        event: Event,
        code: number,
        description: string,
        url: string,
        main: boolean,
      ) => void,
    ): void;
    on(
      event: "render-process-gone",
      listener: (event: Event, details: { reason: string; exitCode: number }) => void,
    ): void;
  };
};

export function observeWindowDiagnostics(
  window: DiagnosticWindow,
  log: DiagnosticLog,
  sinceStart: () => number,
) {
  const fields = () => ({ windowId: window.id, msSinceStart: sinceStart() });
  log("window-created", fields());
  window.once("ready-to-show", () => log("window-ready", fields()));
  window.webContents.once("dom-ready", () => log("dom-ready", fields()));
  window.webContents.once("did-finish-load", () => log("page-loaded", fields()));
  window.webContents.on("did-fail-load", (_event, code, _description, _url, isMainFrame) => {
    // URLs and error text can contain private workspace or authentication data.
    if (isMainFrame && code !== -3) log("page-load-failed", { ...fields(), code });
  });
  window.webContents.on("render-process-gone", (_event, details) => {
    log("renderer-gone", { ...fields(), reason: details.reason, exitCode: details.exitCode });
  });
  // Capture the first stall and recovery, without writing on every repeated stall.
  window.once("unresponsive", () => {
    log("window-unresponsive", fields());
    window.once("responsive", () => log("window-responsive", fields()));
  });
}
