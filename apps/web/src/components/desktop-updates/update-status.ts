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
  getReadSnapshot: () => { error: boolean; reading: boolean };
  retry: () => void;
};

const stores = new WeakMap<UpdatesSource, DesktopUpdatesStore>();

export function desktopUpdatesStore(bridge: UpdatesSource): DesktopUpdatesStore {
  const existing = stores.get(bridge);
  if (existing) return existing;
  let status: DesktopUpdateStatus | undefined;
  const listeners = new Set<() => void>();
  let stop: (() => void) | undefined;
  let revision = 0;
  let readState = { error: false, reading: false };
  const notify = () => {
    for (const listener of listeners) listener();
  };
  const set = (next: DesktopUpdateStatus) => {
    status = next;
    readState = { error: false, reading: false };
    notify();
  };
  const read = async () => {
    const current = ++revision;
    readState = { error: false, reading: true };
    notify();
    try {
      const initial = await bridge.get();
      if (current === revision && stop) set(initial);
    } catch {
      if (current !== revision || !stop) return;
      readState = { error: true, reading: false };
      notify();
    }
  };
  const start = () => {
    const before = revision;
    const unsubscribe = bridge.onChange((next) => {
      revision++;
      set(next);
    });
    stop = unsubscribe;
    if (revision === before) void read();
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
        revision++;
      };
    },
    getSnapshot: () => status,
    getReadSnapshot: () => readState,
    retry: () => {
      if (stop && !readState.reading) void read();
    },
  };
  stores.set(bridge, store);
  return store;
}

const idleRead = { error: false, reading: false };
const noUpdates: DesktopUpdatesStore = {
  subscribe: () => () => {},
  getSnapshot: () => undefined,
  getReadSnapshot: () => idleRead,
  retry: () => {},
};

export function useDesktopUpdates(bridge: DesktopUpdatesAPI | undefined) {
  const store = bridge ? desktopUpdatesStore(bridge) : noUpdates;
  return useSyncExternalStore(store.subscribe, store.getSnapshot, () => undefined);
}

export function useDesktopUpdatesRead(bridge: DesktopUpdatesAPI | undefined) {
  const store = bridge ? desktopUpdatesStore(bridge) : noUpdates;
  const state = useSyncExternalStore(store.subscribe, store.getReadSnapshot, () => idleRead);
  return { ...state, retry: store.retry };
}

export type UpdateNoticeAction = "install" | "download" | "retry";

interface UpdateNoticeContent {
  key: string;
  tone: NonNullable<ComponentProps<typeof ContentNotice>["tone"]>;
  title: string;
  description: string;
  progress?: number;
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
        title: "Update available",
        description: `Version ${state.version}. Download and replace Substrate in Applications.`,
        action: { kind: "download", label: "Download" },
      };
    case "downloading":
      return {
        key: `downloading:${state.version}`,
        tone: "default",
        title: "Downloading update",
        description: "You can keep working.",
        progress: Math.floor(state.percent),
      };
    case "ready":
      return {
        key: `ready:${state.version}`,
        tone: "default",
        title: "Update ready",
        description: `Version ${state.version} is ready. Restart when it suits you.`,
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
