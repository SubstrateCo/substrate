import { exposeBridge, type IpcValue } from "@substrate/contracts/desktop/ipc";
import {
  channel,
  eventChannel,
  methods,
  screenNotificationEvent,
  type ScreenNotificationEvent,
  type ScreenNotificationsBridge,
} from "@substrate/contracts/desktop/screen-notifications-ipc";

import { observeRenderer } from "./performance-preload.ts";
import { subscribe } from "./preload-events.ts";
import { isTrustedFrame } from "./trusted-frame.ts";
import { contextBridge, ipcRenderer } from "electron";

if (isTrustedFrame()) {
  observeRenderer("overlay");
  const bridge: ScreenNotificationsBridge = {
    ...exposeBridge(channel, methods, ipcRenderer.invoke.bind(ipcRenderer)),
    onEvent: (callback: (event: ScreenNotificationEvent) => void) =>
      subscribe<IpcValue>(eventChannel, (value) => {
        const parsed = screenNotificationEvent.safeParse(value);
        if (parsed.success) callback(parsed.data);
      }),
  };
  contextBridge.exposeInMainWorld("substrateScreenNotifications", bridge);
}
