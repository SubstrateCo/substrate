import { desktopOrigin } from "@substrate/contracts/desktop/links";

import { confirmDiscardDrafts } from "@/lib/navigation/unsaved-drafts";

type WorkerUpdateState = "idle" | "ready" | "updating" | "unavailable";
let state: WorkerUpdateState = "idle";
let registration: ServiceWorkerRegistration | undefined;
let checking: Promise<void> | undefined;
const listeners = new Set<() => void>();
const publish = (next: WorkerUpdateState) => {
  state = next;
  listeners.forEach((listener) => listener());
};
export const browserUpdates = {
  getSnapshot: () => state,
  subscribe: (listener: () => void) => {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  },
};

/** Never activate or reload a waiting update without the person's consent. */
export function registerServiceWorker() {
  // Meeting windows have no auth bridge, but still load the bundled desktop origin.
  if (typeof location !== "undefined" && location.origin === desktopOrigin) return;
  if (!("serviceWorker" in navigator)) return;
  void navigator.serviceWorker
    .register("/sw.js", { updateViaCache: "none" })
    .then((worker) => {
      registration = worker;
      worker.active?.postMessage({ type: "ROTATE_BUILDS", build: __SUBSTRATE_BUILD__ });
      const waiting = () => {
        if (worker.waiting && navigator.serviceWorker.controller) publish("ready");
      };
      waiting();
      worker.addEventListener("updatefound", () => {
        worker.installing?.addEventListener("statechange", waiting);
      });
    })
    .catch(() => publish("unavailable"));
}

export function checkBrowserUpdate() {
  if (!registration) return Promise.resolve();
  const worker = registration;
  checking ??= worker
    .update()
    .then(() => waitForInstallation(worker.installing))
    .finally(() => {
      checking = undefined;
    });
  return checking;
}

function waitForInstallation(worker: ServiceWorker | null) {
  if (!worker || worker.state === "installed" || worker.state === "activated")
    return Promise.resolve();
  return new Promise<void>((resolve, reject) => {
    const finish = () => {
      clearTimeout(timeout);
      worker.removeEventListener("statechange", changed);
    };
    const changed = () => {
      if (worker.state === "installed" || worker.state === "activated") {
        finish();
        resolve();
      } else if (worker.state === "redundant") {
        finish();
        reject(new Error("The new app could not be installed."));
      }
    };
    const timeout = setTimeout(() => {
      finish();
      reject(new Error("The app update timed out."));
    }, 15_000);
    worker.addEventListener("statechange", changed);
    changed();
  });
}

function canReloadBuild(storage: Pick<Storage, "getItem">, build: string) {
  return storage.getItem("substrate:recovery-build") !== build;
}

export async function prepareBrowserRecovery({
  storage,
  build,
  confirm,
  prepare,
  apply,
  hasWaitingUpdate,
}: {
  storage: Pick<Storage, "getItem" | "setItem">;
  build: string;
  confirm: () => Promise<boolean>;
  prepare: () => Promise<void>;
  apply: () => void;
  hasWaitingUpdate: () => boolean;
}) {
  if (!(await confirm())) return "cancelled";
  await prepare();
  if (!hasWaitingUpdate()) {
    if (!canReloadBuild(storage, build)) return "unavailable";
    storage.setItem("substrate:recovery-build", build);
  }
  apply();
  return "updating";
}

export async function updateBrowser() {
  const outcome = await prepareBrowserRecovery({
    storage: sessionStorage,
    build: __SUBSTRATE_BUILD__,
    confirm: confirmDiscardDrafts,
    prepare: async () => {
      publish("updating");
      await checkBrowserUpdate();
    },
    apply: activateUpdate,
    hasWaitingUpdate: () => Boolean(registration?.waiting),
  }).catch((error: Error) => {
    publish("unavailable");
    throw error;
  });
  if (outcome === "unavailable") publish("unavailable");
}

function activateUpdate() {
  const waiting = registration?.waiting;
  if (!waiting) {
    window.location.reload();
    return;
  }
  // Controller changes in other tabs do not reload this tab.
  const changed = () => {
    clearTimeout(timeout);
    navigator.serviceWorker.removeEventListener("controllerchange", changed);
    window.location.reload();
  };
  const timeout = setTimeout(() => {
    navigator.serviceWorker.removeEventListener("controllerchange", changed);
    publish("unavailable");
  }, 15_000);
  navigator.serviceWorker.addEventListener("controllerchange", changed);
  waiting.postMessage({ type: "SKIP_WAITING" });
}
