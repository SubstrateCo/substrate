import {
  agentWorkChangeChannel,
  type AgentWorkChange,
} from "@substrate/contracts/agent-work/desktop";
import type { CompatibilityPolicy } from "@substrate/contracts/compatibility";
import {
  authChangeChannel,
  statusChangeChannel,
  skillsChangeChannel,
  type HarnessChange,
  type HarnessSkillsChange,
} from "@substrate/contracts/harness/ipc";
import type { PreviewCapture } from "@substrate/contracts/interfaces";
import type { NoticeTarget } from "@substrate/contracts/notifications/notice";
import {
  realtimeEventChannel,
  type RealtimeUpdate,
  type RealtimeView,
} from "@substrate/contracts/realtime";

import { createAgentWorkService } from "../agents/service.ts";
import { createUsagePriceCache } from "../agents/usage/price-cache.ts";
import { sessionTokenCookie } from "../auth/session-token.ts";
import { createHarnessController } from "../harness/controller/harness-controller.ts";
import { createHarnessProcess, type WorkerRetention } from "../harness/worker/harness-process.ts";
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
import { createMessageNotifications } from "../transport/notices/message-notifications.ts";
import type { NativeAlert } from "../transport/notices/native-alerts.ts";
import {
  readAgentAlerts,
  readAlertPreferences,
  readNotificationFeed,
  sharedRead,
} from "../transport/notices/notification-feed.ts";
import { createRealtimeController } from "../transport/realtime/controller.ts";
import { createDesktopPresenceActivity } from "../transport/realtime/presence-activity.ts";
import { createLifecycle } from "./lifecycle.ts";
import { powerMonitor, safeStorage, utilityProcess } from "electron";

export function composeDesktop(options: {
  backend: string;
  capturePreview?: PreviewCapture;
  fetchAPI: (url: string, init: RequestInit) => Promise<Response>;
  getCookie(): string;
  accountsDirectory: string;
  cacheDirectory: string;
  installationId: string;
  device: { name: string; platform: string };
  workerEntry: string;
  migrationsDirectory?: string;
  emit(
    channel: string,
    value: AgentWorkChange | RealtimeUpdate | HarnessChange | HarnessSkillsChange,
  ): void;
  showNotification?: (alert: NativeAlert, onClick: () => Promise<void>) => (() => void) | undefined;
  openNotification?: (target: NoticeTarget) => void;
  screenNotifications?: Pick<ScreenNotifications, "center" | "store" | "deactivate">;
  openExternal?: (url: string) => void;
  openCalendarEvent?: (target: CalendarEventTarget) => void;
  pickWorkspace?: () => Promise<string | null>;
  blocked: () => boolean;
  onRealtimeIncompatible?: (policy: CompatibilityPolicy) => void;
  onRealtimeHandshakeIncompatible?: () => void;
}) {
  const authority = new DesktopSessionAuthority(options);
  const usagePrices = createUsagePriceCache({ directory: options.cacheDirectory });
  const agentWork = createAgentWorkService({
    ...options,
    resetConnections: (): Promise<void> => mcp.reset(),
    authority,
    usagePrices: (ids) => usagePrices.read(ids),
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
    onChange: (scope) => harness.resetMcpConnection(scope),
  });
  const retention = new Set<() => WorkerRetention>();
  const harness = createHarnessController({
    ...options,
    authority,
    diagnostic: createDiagnosticLog(join(options.cacheDirectory, "harness-controller.log")),
    onAuthChange: (change) => options.emit(authChangeChannel, change),
    onStatusChange: (change) => options.emit(statusChangeChannel, change),
    onSkillsChange: (change) => options.emit(skillsChangeChannel, change),
    localToolHandler: (request) => agentWork.handleLocalTool(request),
    mcpServers: agentWork.mcpServers,
    workspaces: agentWork.workspaces,
    pickWorkspace: options.pickWorkspace ?? (async () => null),
    onResult: (request, result, decided) => agentWork.observeToolCall(request, result, decided),
    approval: {
      status: (organizationId, requestId) => agentWork.requestStatus(organizationId, requestId),
      waiting: (request, requestId) => agentWork.awaitApproval(request, requestId),
      nextChange: (organizationId, milliseconds) =>
        agentWork.nextChange(organizationId, milliseconds),
    },
    createWorker: (directory, proxy, localTools, onAuthChange, onStatusChange, gateway) =>
      createHarnessProcess(
        utilityProcess,
        options.workerEntry,
        directory,
        (event) => agentWork.onHarnessEvent(event),
        proxy,
        localTools,
        {
          log: createDiagnosticLog(join(directory, "logs", "harness-worker.log")),
          gateway,
          retention,
        },
        (request) => mcp.credentials(request),
        onAuthChange,
        onStatusChange,
      ),
  });
  let notificationOrganization: string | null = null;
  const alertPreferences = sharedRead(() => readAlertPreferences(options));
  const alerts = {
    readPreferences: () => alertPreferences.read(),
    sessionKey: () => sessionTokenCookie(options.getCookie()),
    show: options.showNotification ?? (() => undefined),
    open: options.openNotification ?? (() => {}),
  };
  const notifications = createMessageNotifications({
    ...alerts,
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
      agentWork.onRealtime(event);
      void meetingReminders?.receive(event);
      if (event.type === "ready") void agentNotifications.reconcile();
      else void agentNotifications.receive(event);
      if (event.type === "ready") void notifications.connect(notificationOrganization);
      else if (event.type === "status" && event.status !== "connected") notifications.disconnect();
      else void notifications.receive(event);
    },
  });
  // Timers stop while the machine sleeps: at wake, end a socket that no longer hears the server.
  powerMonitor.on("resume", () => socket.checkLiveness());
  let stopPresence: (() => void) | undefined;
  const realtime = {
    connect(input: { organizationId: string | null }) {
      if (options.blocked()) return;
      notificationOrganization = input.organizationId;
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
      notificationOrganization = null;
      stopPresence?.();
      stopPresence = undefined;
      notifications.disconnect();
      agentNotifications.disconnect();
      socket.disconnect();
    },
    watchPresence: (input: { actorIds: string[]; refresh?: boolean }) =>
      socket.watchPresence(input),
    setViewing: (input: { views: RealtimeView[] }) => socket.setViewing(input),
  };
  const lifecycle = createLifecycle({
    stopAgentWork: () => agentWork.stop(),
    closeSessions: () => harness.closeSessions(),
    disposeWorker: () => {
      harness.disconnect();
      authority.invalidate();
    },
    disconnectRealtime: () => {
      agentNotifications.reset();
      alertPreferences.restart();
      realtime.disconnect();
      meetingReminders?.disconnect();
      screen?.deactivate();
    },
  });
  return {
    harness,
    workerRetention: () => Array.from(retention, (read) => read()),
    realtimeChanges: () => realtimeChanges,
    agentWork,
    mcp,
    realtime,
    authority,
    meetingReminders,
    ...lifecycle,
  };
}
import { createDiagnosticLog } from "./diagnostic-log.ts";
import { join } from "node:path";
