import {
  agentWorkChangeChannel,
  type AgentWorkChange,
} from "@substrate/contracts/agent-work/desktop";
import { authChangeChannel, type HarnessAuthChange } from "@substrate/contracts/harness/ipc";
import type { NoticeTarget } from "@substrate/contracts/notifications/notice";
import { realtimeEventChannel, type RealtimeUpdate } from "@substrate/contracts/realtime";

import { createAgentWorkService } from "../agents/service.ts";
import { sessionTokenCookie } from "../auth/auth-client.ts";
import { createHarnessController } from "../harness/controller/harness-controller.ts";
import { createHarnessProcess } from "../harness/worker/harness-process.ts";
import { createMcpConnectionService } from "../mcp/connection-service.ts";
import { safeStorageCipher } from "../mcp/vault.ts";
import {
  createMeetingReminders,
  type CalendarEventTarget,
} from "../notifications/meetings/meeting-reminders.ts";
import type { ScreenNotifications } from "../notifications/screen-notifications.ts";
import { DesktopSessionAuthority } from "../session/desktop-session-authority.ts";
import { readCalendarFeed } from "../transport/calendar-feed.ts";
import { createAgentNotifications } from "../transport/notices/agent-notifications.ts";
import {
  createMessageNotifications,
  type NativeAlert,
} from "../transport/notices/message-notifications.ts";
import {
  readAgentAlerts,
  readAlertPreferences,
  readNotificationFeed,
} from "../transport/notices/notification-feed.ts";
import { createRealtimeController } from "../transport/realtime/controller.ts";
import { createDesktopPresenceActivity } from "../transport/realtime/presence-activity.ts";
import { createLifecycle } from "./lifecycle.ts";
import { powerMonitor, safeStorage, utilityProcess } from "electron";

export function composeDesktop(options: {
  backend: string;
  fetchAPI: (url: string, init: RequestInit) => Promise<Response>;
  getCookie(): string;
  accountsDirectory: string;
  installationId: string;
  device: { name: string; platform: string };
  workerEntry: string;
  migrationsDirectory?: string;
  emit(channel: string, value: AgentWorkChange | RealtimeUpdate | HarnessAuthChange): void;
  showNotification?: (alert: NativeAlert, onClick: () => Promise<void>) => () => void;
  openNotification?: (target: NoticeTarget) => void;
  screenNotifications?: Pick<ScreenNotifications, "center" | "store" | "deactivate">;
  openExternal?: (url: string) => void;
  openCalendarEvent?: (target: CalendarEventTarget) => void;
  pickWorkspace?: () => Promise<string | null>;
}) {
  const authority = new DesktopSessionAuthority(options);
  const agentWork = createAgentWorkService({
    ...options,
    authority,
    harness: {
      synchronize: () => harness.run("synchronize").then(() => {}),
      execute: (command) => harness.execute(command),
      closeOrganization: (organizationId) => harness.closeOrganization(organizationId),
    },
    notify: (change) => options.emit(agentWorkChangeChannel, change),
    log: (message) => console.warn(message),
  });
  const mcp = createMcpConnectionService({
    organization: async () => {
      const auth = await authority.verify();
      return {
        organizationId: auth.organizationId,
        catalog: () => authority.catalogFor(auth.organizationId),
      };
    },
    store: (organizationId) => agentWork.mcpConnections(organizationId),
    cipher: safeStorageCipher(safeStorage),
    openBrowser: options.openExternal ?? (() => {}),
  });
  const harness = createHarnessController({
    ...options,
    authority,
    onAuthChange: (change) => options.emit(authChangeChannel, change),
    localToolHandler: (request) => agentWork.handleLocalTool(request),
    mcpServers: agentWork.mcpServers,
    workspaces: agentWork.workspaces,
    pickWorkspace: options.pickWorkspace ?? (async () => null),
    onResult: (request, result, decided) => agentWork.observeToolCall(request, result, decided),
    approval: {
      status: (organizationId, requestId) => agentWork.requestStatus(organizationId, requestId),
      waiting: (request, requestId) => agentWork.awaitApproval(request, requestId),
    },
    createWorker: (directory, proxy, localTools, onAuthChange) =>
      createHarnessProcess(
        utilityProcess,
        options.workerEntry,
        directory,
        (event) => agentWork.onHarnessEvent(event),
        proxy,
        localTools,
        {},
        (request) => mcp.credentials(request),
        onAuthChange,
      ),
  });
  let notificationOrganization: string | null = null;
  const notifications = createMessageNotifications({
    read: (organizationId) => readNotificationFeed(options, organizationId),
    readPreferences: () => readAlertPreferences(options),
    sessionKey: () => options.getCookie(),
    show: options.showNotification ?? (() => () => {}),
    open: options.openNotification ?? (() => {}),
  });
  const agentNotifications = createAgentNotifications({
    read: () => readAgentAlerts(options),
    readPreferences: () => readAlertPreferences(options),
    sessionKey: () => options.getCookie(),
    show: options.showNotification ?? (() => () => {}),
    open: options.openNotification ?? (() => {}),
  });
  const screen = options.screenNotifications;
  const meetingReminders =
    screen &&
    createMeetingReminders({
      read: (organizationId, range) => readCalendarFeed(options, organizationId, range),
      sessionKey: () => sessionTokenCookie(options.getCookie()),
      center: screen.center,
      store: screen.store,
      openExternal: options.openExternal ?? (() => {}),
      openEvent: options.openCalendarEvent ?? (() => {}),
    });
  let notificationRecovery: ReturnType<typeof setInterval> | undefined;
  const socket = createRealtimeController({
    backend: options.backend,
    getCookie: () => options.getCookie(),
    emit: (event) => {
      options.emit(realtimeEventChannel, event);
      agentWork.onRealtime(event);
      void meetingReminders?.receive(event);
      // A ready socket may have missed agent-work hints; the first read only seeds.
      if (event.type === "ready") void agentNotifications.reconcile();
      else void agentNotifications.receive(event);
      if (event.type === "ready") void notifications.connect(notificationOrganization);
      else if (event.type === "status" && event.status !== "connected") notifications.disconnect();
      else void notifications.receive(event);
    },
  });
  let stopPresence: (() => void) | undefined;
  const realtime = {
    connect(input: { organizationId: string | null }) {
      notificationOrganization = input.organizationId;
      notifications.disconnect();
      void meetingReminders?.connect(input.organizationId);
      stopPresence?.();
      stopPresence = createDesktopPresenceActivity({
        powerMonitor,
        onChange: (activity) => socket.setPresenceActivity({ activity }),
      });
      socket.connect(input);
      clearInterval(notificationRecovery);
      notificationRecovery = setInterval(() => {
        void notifications.reconcile();
        void agentNotifications.reconcile();
      }, 30_000);
      notificationRecovery.unref();
    },
    disconnect() {
      notificationOrganization = null;
      stopPresence?.();
      stopPresence = undefined;
      notifications.disconnect();
      agentNotifications.disconnect();
      clearInterval(notificationRecovery);
      notificationRecovery = undefined;
      socket.disconnect();
    },
    watchPresence: (input: { actorIds: string[]; refresh?: boolean }) =>
      socket.watchPresence(input),
  };
  const lifecycle = createLifecycle({
    stopAgentWork: () => agentWork.stop(),
    closeSessions: () => harness.closeSessions(),
    disposeWorker: () => {
      harness.disconnect();
      authority.invalidate();
    },
    disconnectRealtime: () => {
      realtime.disconnect();
      meetingReminders?.disconnect();
      screen?.deactivate();
    },
  });
  return { harness, agentWork, mcp, realtime, authority, meetingReminders, ...lifecycle };
}
