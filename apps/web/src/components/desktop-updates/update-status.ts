import type {
  DesktopUpdatesAPI,
  DesktopUpdateStatus,
} from "@substrate/contracts/desktop/updates-ipc";

import { useSyncExternalStore, type ComponentProps } from "react";

import type { ContentNotice } from "@/components/feedback/content-notice";

type UpdatesSource = Pick<DesktopUpdatesAPI, "get" | "onChange">;

type DesktopUpdatesStore = {
  subscribe: (listener: () => void) => () => void;
  getSnapshot: () => DesktopUpdateStatus | undefined;
};

const stores = new WeakMap<UpdatesSource, DesktopUpdatesStore>();

export function desktopUpdatesStore(bridge: UpdatesSource): DesktopUpdatesStore {
  const existing = stores.get(bridge);
  if (existing) return existing;
  let status: DesktopUpdateStatus | undefined;
  const listeners = new Set<() => void>();
  let stop: (() => void) | undefined;
  const set = (next: DesktopUpdateStatus) => {
    status = next;
    for (const listener of listeners) listener();
  };
  const start = () => {
    let receivedChange = false;
    const unsubscribe = bridge.onChange((next) => {
      receivedChange = true;
      set(next);
    });
    stop = unsubscribe;
    const isLatestSubscription = () => stop === unsubscribe;
    bridge
      .get()
      .then((initial) => {
        if (!receivedChange && isLatestSubscription()) set(initial);
      })
      .catch(() => {});
  };
  const store: DesktopUpdatesStore = {
    subscribe(listener) {
      listeners.add(listener);
      if (!stop) start();
      return () => {
        listeners.delete(listener);
        if (listeners.size) return;
        stop?.();
        stop = undefined;
      };
    },
    getSnapshot: () => status,
  };
  stores.set(bridge, store);
  return store;
}

const noUpdates: DesktopUpdatesStore = { subscribe: () => () => {}, getSnapshot: () => undefined };

export function useDesktopUpdates(bridge: DesktopUpdatesAPI | undefined) {
  const store = bridge ? desktopUpdatesStore(bridge) : noUpdates;
  return useSyncExternalStore(store.subscribe, store.getSnapshot, () => undefined);
}

export type UpdateNoticeAction = "install" | "download" | "retry";

interface UpdateNoticeContent {
  key: string;
  tone: NonNullable<ComponentProps<typeof ContentNotice>["tone"]>;
  title: string;
  description: string;
  action?: { kind: UpdateNoticeAction; label: string };
}

export function updateNoticeContent(status: DesktopUpdateStatus): UpdateNoticeContent | undefined {
  const { install, state } = status;
  if (install === "unavailable") return undefined;
  switch (state.status) {
    case "available":
      if (install !== "manual") return undefined;
      return {
        key: `available:${state.version}`,
        tone: "default",
        title: `Substrate ${state.version} is available`,
        description: "Download the new version and replace the app in Applications.",
        action: { kind: "download", label: "Download" },
      };
    case "downloading":
      return {
        key: `downloading:${state.version}`,
        tone: "default",
        title: `Downloading Substrate ${state.version}`,
        description: `${Math.floor(state.percent)}% done. You can keep working.`,
      };
    case "ready":
      return {
        key: `ready:${state.version}`,
        tone: "default",
        title: "Update ready",
        description: `Restart Substrate to update to version ${state.version}.`,
        action: { kind: "install", label: "Restart to update" },
      };
    case "error":
      return {
        key: "error",
        tone: "error",
        title: "Couldn’t update Substrate",
        description: "Check your connection, then try again.",
        action: { kind: "retry", label: "Try again" },
      };
    case "idle":
    case "checking":
    case "current":
    case "installing":
      return undefined;
  }
}

export function updateRailLabel({ install, state }: DesktopUpdateStatus) {
  if (install === "unavailable") return undefined;
  switch (state.status) {
    case "available":
      return "Update available";
    case "downloading":
      return "Downloading update";
    case "ready":
      return "Update ready";
    case "idle":
    case "checking":
    case "current":
    case "error":
    case "installing":
      return undefined;
  }
}
