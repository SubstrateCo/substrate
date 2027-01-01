import { createDaemonClient } from "@substrate/agent-daemon-client";
import type { DaemonEvent } from "@substrate/contracts/agent-daemon";
import type { CompatibilityPolicy } from "@substrate/contracts/compatibility";
import type { PreviewCapture } from "@substrate/contracts/interfaces";
import type { NoticeTarget } from "@substrate/contracts/notifications/notice";
import {
  realtimeEventChannel,
  type RealtimeUpdate,
  type RealtimeView,
} from "@substrate/contracts/realtime";

import { sessionTokenCookie } from "../auth/session-token.ts";
import { safeStorageCipher } from "../mcp/vault.ts";
import {
  createMeetingReminders,
  type CalendarEventTarget,
} from "../notifications/meetings/meeting-reminders.ts";
import type { ScreenNotifications } from "../notifications/screen-notifications.ts";
import { readCalendarFeed } from "../transport/calendar-feed.ts";
import { createAccountMessageNotifications } from "../transport/notices/account-message-notifications.ts";
import { createAgentNotifications } from "../transport/notices/agent-notifications.ts";
import { backgroundWorkspaceAlert, type NativeAlert } from "../transport/notices/native-alerts.ts";
import {
  readAgentAlerts,
  readAlertPreferences,
  readNotificationFeed,
  readNotificationWorkspaces,
  sharedRead,
} from "../transport/notices/notification-feed.ts";
import { createRealtimeController } from "../transport/realtime/controller.ts";
import { createDesktopPresenceActivity } from "../transport/realtime/presence-activity.ts";
import { createLifecycle } from "./lifecycle.ts";
import { powerMonitor, safeStorage } from "electron";

export function composeDesktop(options: {
  backend: string;
  capturePreview?: PreviewCapture;
  fetchAPI: (url: string, init: RequestInit) => Promise<Response>;
  getCookie(): string;
  accountsDirectory: string;
  cacheDirectory: string;
  installationId: string;
  device: { name: string; platform: string };
  daemonEntry: string;
  emit(channel: string, value: DaemonEvent | RealtimeUpdate): void;
  showNotification?: (
    alert: NativeAlert,
    onClick: () => Promise<void>,
    backgroundWorkspace: boolean,
  ) => (() => void) | undefined;
  openNotification?: (target: NoticeTarget) => void;
  screenNotifications?: Pick<ScreenNotifications, "center" | "store" | "deactivate">;
  openExternal?: (url: string) => void;
  openCalendarEvent?: (target: CalendarEventTarget) => void;
  pickWorkspace?: () => Promise<string | null>;
  blocked: () => boolean;
  onRealtimeIncompatible?: (policy: CompatibilityPolicy) => void;
  onRealtimeHandshakeIncompatible?: () => void;
}) {
  const { backend, installationId, accountsDirectory, cacheDirectory, device } = options;
  const daemon = createDaemonClient({
    ...options,
    config: { backend, installationId, accountsDirectory, cacheDirectory, device },
    entry: options.daemonEntry,
    executable: process.execPath,
    cipher: safeStorageCipher(safeStorage),
  });
  const alertPreferences = sharedRead(() => readAlertPreferences(options));
  let activeOrganizationId: string | null = null;
  const alerts = {
    readPreferences: () => alertPreferences.read(),
    sessionKey: () => sessionTokenCookie(options.getCookie()),
    show: (alert: NativeAlert, click: () => Promise<void>, organizationId?: string) =>
      options.showNotification?.(
        alert,
        click,
        backgroundWorkspaceAlert(organizationId, activeOrganizationId),
      ),
    open: options.openNotification ?? (() => {}),
  };
  const notifications = createAccountMessageNotifications({
    ...alerts,
    workspaces: () => readNotificationWorkspaces(options),
    read: (organizationId, signal) => readNotificationFeed(options, organizationId, signal),
  });
  const agentNotifications = createAgentNotifications({
    ...alerts,
    read: (signal) => readAgentAlerts(options, signal),
  });
  const screen = options.screenNotifications;
  const meetingReminders =
    screen &&
    createMeetingReminders({
      read: (organizationId, range, signal) =>
        readCalendarFeed(options, organizationId, range, signal),
      sessionKey: alerts.sessionKey,
      center: screen.center,
      store: screen.store,
      openExternal: options.openExternal ?? (() => {}),
      openEvent: options.openCalendarEvent ?? (() => {}),
    });
  let realtimeChanges = 0;
  let switching = false;
  const socket = createRealtimeController({
    backend: options.backend,
    getCookie: () => options.getCookie(),
    onIncompatible: options.onRealtimeIncompatible,
    onHandshakeIncompatible: options.onRealtimeHandshakeIncompatible,
    emit: (event) => {
      if (event.type === "change") realtimeChanges++;
      const settingsChanged =
        event.type === "change" && event.domain === "notification-preferences";
      if (event.type === "ready" || settingsChanged) alertPreferences.restart();
      options.emit(realtimeEventChannel, event);
      daemon.onRealtime(event);
      void meetingReminders?.receive(event);
      if (event.type === "ready") void agentNotifications.reconcile();
      else void agentNotifications.receive(event);
      if (event.type === "ready") void notifications.ready(event);
      else if (event.type === "status" && event.status === "forbidden") notifications.reset();
      else if (event.type === "status" && event.status === "disconnected" && !switching)
        notifications.suspend();
      else void notifications.receive(event);
    },
  });
  // Timers stop while the machine sleeps: at wake, end a socket that no longer hears the server.
  powerMonitor.on("resume", () => socket.checkLiveness());
  let stopPresence: (() => void) | undefined;
  const realtime = {
    connect(input: { organizationId: string | null }) {
      if (options.blocked()) return;
      activeOrganizationId = input.organizationId;
      notifications.disconnect();
      void meetingReminders?.connect(input.organizationId);
      stopPresence?.();
      stopPresence = createDesktopPresenceActivity({
        powerMonitor,
        onChange: (activity) => socket.setPresenceActivity({ activity }),
      });
      socket.connect(input);
    },
    disconnect() {
      stopPresence?.();
      stopPresence = undefined;
      notifications.disconnect();
      agentNotifications.disconnect();
      switching = true;
      socket.disconnect();
      switching = false;
    },
    watchPresence: (input: { actorIds: string[]; refresh?: boolean }) =>
      socket.watchPresence(input),
    setViewing: (input: { views: RealtimeView[] }) => socket.setViewing(input),
  };
  const lifecycle = createLifecycle({
    stopDaemon: daemon.shutdown,
    disconnectRealtime: () => {
      agentNotifications.reset();
      notifications.reset();
      activeOrganizationId = null;
      alertPreferences.restart();
      realtime.disconnect();
      meetingReminders?.disconnect();
      screen?.deactivate();
    },
  });
  return {
    daemon,
    diagnostics: () => daemon.diagnostics(),
    realtimeChanges: () => realtimeChanges,
    realtime,
    meetingReminders,
    ...lifecycle,
  };
}
