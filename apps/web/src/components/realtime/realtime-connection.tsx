import type { RealtimeStatus } from "@substrate/contracts/realtime";

import { onlineManager, useIsMutating, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "@tanstack/react-router";

import {
  useContext,
  useEffect,
  useMemo,
  useReducer,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";

import { compatibility } from "@/api/compatibility/client";
import { PresenceContext } from "@/components/presence/use-presence";
import { RealtimeContainerContext } from "@/components/realtime/realtime-container-context";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { useMinWidth } from "@/hooks/media/use-media-query";
import { useDelayedLoading } from "@/hooks/timing/use-delayed-loading";
import { realtimeBridge } from "@/lib/desktop/bridges";
import { createBrowserPresenceActivity } from "@/lib/presence/activity";
import { watchNotificationTray } from "@/lib/push/tray";
import { createBrowserRealtime } from "@/lib/realtime/browser";
import { createRealtimeRelaySource, createRelayedRealtime } from "@/lib/realtime/relay";
import { refreshSession } from "@/queries/auth/session";
import { workspaceSwitchKey } from "@/queries/organizations/selection-mutations";
import { createPresenceSubscription } from "@/queries/presence/subscription";
import { createRealtimeCache, type RealtimeHealth } from "@/queries/realtime/cache";
import { realtimeHealth } from "@/queries/realtime/health";
import { createReturnReconcile } from "@/queries/realtime/sync/return-reconcile";
import { realtimeViewing } from "@/queries/realtime/viewing";

type LiveState = { socket: RealtimeStatus; health: RealtimeHealth };

function liveState(state: LiveState, change: Partial<LiveState>): LiveState {
  return { ...state, ...change };
}

function liveStatus({ socket, health }: LiveState): RealtimeStatus {
  if (socket !== "connected") return socket;
  return health === "syncing" ? "connecting" : "connected";
}

export function RealtimeConnection({
  userId,
  organizationId,
  relayed = false,
  children,
}: {
  userId: string;
  organizationId: string | null;
  /** Receive updates from the workspace window instead of opening a connection. */
  relayed?: boolean;
  children: ReactNode;
}) {
  const content = (
    <RealtimeConnectionContent userId={userId} organizationId={organizationId} relayed={relayed}>
      {children}
    </RealtimeConnectionContent>
  );
  return organizationId ? (
    <PresenceProvider key={`${userId}:${organizationId}`} organizationId={organizationId}>
      {content}
    </PresenceProvider>
  ) : (
    content
  );
}

function PresenceProvider({
  organizationId,
  children,
}: {
  organizationId: string;
  children: ReactNode;
}) {
  const queryClient = useQueryClient();
  const value = useMemo(
    () => ({
      organizationId,
      subscription: createPresenceSubscription({ queryClient, organizationId }),
    }),
    [organizationId, queryClient],
  );
  useEffect(() => () => value.subscription.dispose(), [value]);
  return <PresenceContext value={value}>{children}</PresenceContext>;
}

function RealtimeConnectionContent({
  userId,
  organizationId,
  relayed,
  children,
}: {
  userId: string;
  organizationId: string | null;
  relayed: boolean;
  children: ReactNode;
}) {
  const queryClient = useQueryClient();
  const router = useRouter();
  const presence = useContext(PresenceContext)?.subscription;
  const [live, dispatch] = useReducer(liveState, { socket: "connecting", health: "fresh" });
  const status = liveStatus(live);
  // The server can close the old socket before set-active returns. Keep processing
  // access changes, but don't report the departing workspace's closure as an outage.
  const leaving = useIsMutating({ mutationKey: workspaceSwitchKey(userId, organizationId) }) > 0;
  const [container, setContainer] = useState<HTMLDivElement | null>(null);
  useEffect(() => {
    const nativeBridge = relayed ? undefined : realtimeBridge();
    const tray = !nativeBridge && !relayed ? watchNotificationTray() : undefined;
    const bridge = relayed ? createRelayedRealtime() : (nativeBridge ?? createBrowserRealtime());
    let socketStatus: RealtimeStatus = "connecting";
    const relay = relayed ? undefined : createRealtimeRelaySource(() => socketStatus);
    const detachPresence = presence?.attach(bridge);
    presence?.setHidden(document.hidden);
    // The relayed meeting window shows no conversation, so it tells the server nothing.
    const setViewing = bridge.setViewing?.bind(bridge);
    const detachViewing = setViewing
      ? realtimeViewing.bind(organizationId, (views) => {
          void setViewing({ views }).catch(() => {});
        })
      : undefined;
    const activity =
      !nativeBridge && !relayed
        ? createBrowserPresenceActivity({
            onChange: (activity) => {
              void bridge.setPresenceActivity?.({ activity }).catch(() => {});
            },
          })
        : undefined;
    let active = true;
    const controller = new AbortController();
    let connected = false;
    let everConnected = false;
    let status: RealtimeStatus | undefined;
    let accessRevision = 0;
    const tracked = realtimeHealth.open(organizationId);
    const cache = createRealtimeCache({
      queryClient,
      organizationId,
      userId,
      revalidate: async (shouldRefreshSession) => {
        if (shouldRefreshSession) await refreshSession(queryClient, controller.signal);
        if (active) await router.invalidate();
      },
      onHealth: (health) => {
        if (!active) return;
        tracked.update({ health });
        dispatch({ health });
      },
    });
    const returning = createReturnReconcile(({ continuous }) => {
      if (active && connected) void cache.reconcile({ continuous }).catch(() => {});
    });
    const unsubscribe = bridge.onEvent((event) => {
      if (!active || compatibility.getSnapshot().status === "incompatible") return;
      if (event.type === "status") socketStatus = event.status;
      relay?.send(event);
      presence?.receive(event);
      if (event.type === "presence") return;
      tray?.receive(event);
      if (event.type !== "status") {
        const accessChange =
          event.type === "change" &&
          event.domain === "access" &&
          event.organizationId === organizationId;
        const revision = accessChange ? ++accessRevision : accessRevision;
        void cache
          .receive(event)
          .then(() => {
            if (active && accessChange && revision === accessRevision) presence?.refresh();
          })
          .catch(() => {});
      } else {
        if (everConnected && event.status !== status) returning.statusChange();
        status = event.status;
        connected = event.status === "connected";
        // Not `||=`: the React Compiler does not support it and would skip this component.
        if (connected) everConnected = true;
        tracked.update({ socket: event.status });
        dispatch({ socket: event.status });
        if (event.status === "forbidden") void cache.forbidden().catch(() => {});
      }
    });
    const onVisibility = () => {
      presence?.setHidden(document.hidden);
      if (document.visibilityState === "visible") returning.back();
      else returning.leave();
    };
    const leave = () => returning.leave();
    const back = () => returning.back();
    window.addEventListener("blur", leave);
    window.addEventListener("focus", back);
    document.addEventListener("visibilitychange", onVisibility);
    void bridge.connect({ organizationId }).catch(() => {
      if (!active) return;
      tracked.update({ socket: "disconnected" });
      dispatch({ socket: "disconnected" });
    });
    return () => {
      active = false;
      tracked.close();
      controller.abort();
      window.removeEventListener("blur", leave);
      window.removeEventListener("focus", back);
      document.removeEventListener("visibilitychange", onVisibility);
      unsubscribe();
      relay?.close();
      activity?.stop();
      tray?.stop();
      detachPresence?.();
      detachViewing?.();
      cache.dispose();
      void bridge.disconnect().catch(() => {});
    };
  }, [organizationId, userId, queryClient, router, presence, relayed]);
  return (
    <RealtimeContainerContext value={setContainer}>
      {/* The meeting window polls and heartbeats by itself; the workspace window shows this notice. */}
      {!relayed && <RealtimeStatusNotice status={status} container={container} leaving={leaving} />}
      {children}
    </RealtimeContainerContext>
  );
}

const statusText = {
  offline: "Offline · Updates paused",
  connecting: "Reconnecting to live updates",
  disconnected: "Live updates disconnected.",
  forbidden: "Live updates unavailable. Check workspace access.",
};

const subscribeOnline = (notify: () => void) => onlineManager.subscribe(notify);
const isOnline = () => onlineManager.isOnline();

function RealtimeStatusNotice({
  status,
  container,
  leaving,
}: {
  status: RealtimeStatus;
  container: HTMLDivElement | null;
  leaving: boolean;
}) {
  // A normal launch or quick resume should not flash a warning over the composer.
  const online = useSyncExternalStore(subscribeOnline, isOnline);
  const narrow = !useMinWidth("md");
  const state = !online && status !== "forbidden" ? "offline" : status;
  const delayed = state === "offline" || state === "connecting";
  const visible = useDelayedLoading(delayed, 500);
  if (delayed && !visible) return null;
  if (state === "connected" || (leaving && online)) return null;
  const message = statusText[state];
  if (narrow && container)
    return createPortal(
      <div
        role="status"
        className="shrink-0 border-t bg-muted px-3 py-1 text-center text-xs text-muted-foreground"
      >
        {message}
      </div>,
      container,
    );
  const notification = (
    <div
      className={`${container ? "absolute" : "fixed"} pointer-events-none inset-x-page-outlet bottom-safe-3 z-50 flex justify-center`}
    >
      <div className="pointer-events-auto w-max max-w-full min-w-0">
        <Alert role="status">
          <AlertDescription>{message}</AlertDescription>
        </Alert>
      </div>
    </div>
  );
  if (!container) return notification;
  return createPortal(notification, container);
}
