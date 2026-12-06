import type { RealtimeStatus } from "@substrate/contracts/realtime";

import { useQueryClient } from "@tanstack/react-query";
import { useRouter } from "@tanstack/react-router";

import { useContext, useEffect, useMemo, useReducer, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";

import { PresenceContext } from "@/components/presence/use-presence";
import { RealtimeContainerContext } from "@/components/realtime/realtime-container-context";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { realtimeBridge } from "@/lib/desktop/bridges";
import { createBrowserPresenceActivity } from "@/lib/presence/activity";
import { createBrowserRealtime } from "@/lib/realtime/browser";
import { createRealtimeRelaySource, createRelayedRealtime } from "@/lib/realtime/relay";
import { refreshSession } from "@/queries/auth/session";
import { createPresenceSubscription } from "@/queries/presence/subscription";
import { createRealtimeCache, type RealtimeHealth } from "@/queries/realtime/cache";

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
  const [container, setContainer] = useState<HTMLDivElement | null>(null);
  useEffect(() => {
    const nativeBridge = relayed ? undefined : realtimeBridge();
    const bridge = relayed ? createRelayedRealtime() : (nativeBridge ?? createBrowserRealtime());
    let socketStatus: RealtimeStatus = "connecting";
    const relay = relayed ? undefined : createRealtimeRelaySource(() => socketStatus);
    const detachPresence = presence?.attach(bridge);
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
    let accessRevision = 0;
    const cache = createRealtimeCache({
      queryClient,
      organizationId,
      userId,
      revalidate: async (shouldRefreshSession) => {
        if (shouldRefreshSession) await refreshSession(queryClient, controller.signal);
        if (active) await router.invalidate();
      },
      onHealth: (health) => {
        if (active) dispatch({ health });
      },
    });
    const unsubscribe = bridge.onEvent((event) => {
      if (!active) return;
      if (event.type === "status") socketStatus = event.status;
      relay?.send(event);
      presence?.receive(event);
      if (event.type === "presence") return;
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
        connected = event.status === "connected";
        dispatch({ socket: event.status });
        if (event.status === "forbidden") void cache.forbidden().catch(() => {});
      }
    });
    const reconcile = () => {
      if (active && connected) void cache.reconcile().catch(() => {});
    };
    const onVisibility = () => {
      if (document.visibilityState === "visible") reconcile();
    };
    window.addEventListener("focus", reconcile);
    document.addEventListener("visibilitychange", onVisibility);
    void bridge.connect({ organizationId }).catch(() => {
      if (active) dispatch({ socket: "disconnected" });
    });
    return () => {
      active = false;
      controller.abort();
      window.removeEventListener("focus", reconcile);
      document.removeEventListener("visibilitychange", onVisibility);
      unsubscribe();
      relay?.close();
      activity?.stop();
      detachPresence?.();
      cache.dispose();
      void bridge.disconnect().catch(() => {});
    };
  }, [organizationId, userId, queryClient, router, presence, relayed]);
  return (
    <RealtimeContainerContext value={setContainer}>
      {/* The meeting window polls and heartbeats by itself; the workspace window shows this notice. */}
      {!relayed && status !== "connected" && (
        <RealtimeStatusNotice status={status} container={container} />
      )}
      {children}
    </RealtimeContainerContext>
  );
}

const statusText: Record<Exclude<RealtimeStatus, "connected">, string> = {
  connecting: "Reconnecting to live updates",
  disconnected: "Live updates disconnected.",
  forbidden: "Live updates unavailable. Check workspace access.",
};

function RealtimeStatusNotice({
  status,
  container,
}: {
  status: Exclude<RealtimeStatus, "connected">;
  container: HTMLDivElement | null;
}) {
  const notification = (
    <div
      className={`${container ? "absolute" : "fixed"} pointer-events-none inset-x-page-outlet bottom-safe-3 z-50 flex justify-center`}
    >
      <Alert role="status" className="pointer-events-auto w-max max-w-full min-w-0">
        <AlertDescription className="min-w-0 wrap-anywhere">{statusText[status]}</AlertDescription>
      </Alert>
    </div>
  );
  if (!container) return notification;
  return createPortal(notification, container);
}
