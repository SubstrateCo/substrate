import { DraftCheckTimeout } from "../updates/install-preparation.ts";
import type { MessageBoxOptions, WebContents } from "electron";

type RecoveryWindow = {
  isDestroyed(): boolean;
  webContents: Pick<WebContents, "isDestroyed" | "isCrashed" | "getURL" | "reloadIgnoringCache">;
};

type Recovery<W extends RecoveryWindow> = {
  window: () => W | undefined;
  ask: (window: W, options: MessageBoxOptions) => Promise<{ response: number }>;
  offlineURL: string;
  reopen: (window: W) => Promise<void>;
  clearRecords: () => Promise<void>;
  clearMedia: () => Promise<void>;
  prepare: () => Promise<void>;
};

/** This path must work without renderer routing, IPC handlers or a readable SQLite file. */
export function createCacheRecovery<W extends RecoveryWindow>(options: Recovery<W>) {
  let running = false;
  return async function recover() {
    const window = options.window();
    if (running || !window || window.isDestroyed()) return;
    const contents = window.webContents;
    const current = () => window === options.window() && !contents.isDestroyed();
    running = true;
    try {
      const answer = await options.ask(window, {
        type: "question",
        message: "Clear device cache and reload?",
        detail:
          "Removes cached messages, projects and downloaded previews for all workspaces on this device. Saved drafts, sign-in and agent history are kept. You’ll need a connection to refresh data.",
        buttons: ["Cancel", "Clear cache and reload"],
        cancelId: 0,
        defaultId: 0,
      });
      if (answer.response !== 1 || !current()) return;
      const cleared = await Promise.allSettled([options.clearRecords(), options.clearMedia()]);
      if (!current()) return;
      if (cleared.some((result) => result.status === "rejected")) {
        const retry = await options.ask(window, {
          type: "warning",
          message: "Some cached files couldn’t be removed.",
          detail: "Reload to refresh the workspace, then try clearing the cache again.",
          buttons: ["Cancel", "Reload"],
          cancelId: 0,
          defaultId: 0,
        });
        if (retry.response !== 1 || !current()) return;
      }
      if (contents.isCrashed() || contents.getURL() === options.offlineURL) {
        await options.reopen(window);
        return;
      }
      try {
        await options.prepare();
      } catch (error) {
        // A refusal is final. Only an unresponsive renderer needs native consent.
        if (!(error instanceof DraftCheckTimeout) || !current()) return;
        const force = await options.ask(window, {
          type: "warning",
          message: "The workspace isn’t responding.",
          detail:
            "The app couldn’t check for unsaved changes. Reloading may lose unsaved text, edits or selected files.",
          buttons: ["Keep open", "Reload anyway"],
          cancelId: 0,
          defaultId: 0,
        });
        if (force.response !== 1) return;
      }
      if (current()) contents.reloadIgnoringCache();
    } finally {
      running = false;
    }
  };
}
