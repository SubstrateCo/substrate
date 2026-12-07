import {
  presenceWatchLimit,
  type PresenceActivity,
  type PresenceState,
} from "@substrate/contracts/presence";
import type { RealtimeAPI, RealtimeStatus, RealtimeView } from "@substrate/contracts/realtime";

type Listener = () => void;

/**
 * Presence for one workspace connection: the people the person's screens show, their states as
 * the server sends them, the person's own activity, and the conversations open in front. Screens
 * register what they show; the hub watches the union, up to the server's limit, most recent first.
 */
export function createPresenceHub() {
  let realtime: Pick<RealtimeAPI, "watchPresence" | "setPresenceActivity" | "setViewing"> | null =
    null;
  let organizationId: string | null = null;
  const states = new Map<string, PresenceState>();
  const registrations = new Map<number, readonly string[]>();
  const views = new Map<number, RealtimeView>();
  let nextId = 0;
  let status: RealtimeStatus = "disconnected";
  let everConnected = false;
  /** Whether the cache has synced since the socket last became ready, as the web's health. */
  let fresh = false;
  let activity: PresenceActivity = "active";
  const listeners = new Set<Listener>();
  const notify = () => listeners.forEach((listener) => listener());

  function watched() {
    const ids: string[] = [];
    for (const actorIds of [...registrations.values()].reverse())
      for (const id of actorIds) if (!ids.includes(id)) ids.push(id);
    return ids.slice(0, presenceWatchLimit);
  }
  const sendWatch = () => void realtime?.watchPresence?.({ actorIds: watched() });
  const sendViews = () => void realtime?.setViewing?.({ views: [...views.values()] });

  return {
    /** Connects the hub to a workspace's realtime connection. Returns a function that detaches. */
    attach(
      connection: Pick<
        RealtimeAPI,
        "onEvent" | "watchPresence" | "setPresenceActivity" | "setViewing"
      >,
      workspace: string | null,
    ) {
      realtime = connection;
      organizationId = workspace;
      states.clear();
      const unsubscribe = connection.onEvent((event) => {
        if (event.type === "status") {
          status = event.status;
          if (event.status === "connected") everConnected = true;
          // Hints may have been missed while the socket was down; only the next sync restores trust.
          else fresh = false;
          notify();
        } else if (event.type === "presence" && event.organizationId === organizationId) {
          for (const [actorId, state] of event.entries) states.set(actorId, state);
          notify();
        } else if (event.type === "ready") {
          if (fresh) {
            fresh = false;
            notify();
          }
          // A new socket learns again what this device shows and does.
          void realtime?.setPresenceActivity?.({ activity });
          void realtime?.watchPresence?.({ actorIds: watched(), refresh: true });
          sendViews();
        }
      });
      void connection.setPresenceActivity?.({ activity });
      sendWatch();
      sendViews();
      return () => {
        unsubscribe();
        if (realtime === connection) realtime = null;
        states.clear();
        status = "disconnected";
        everConnected = false;
        fresh = false;
        notify();
      };
    },
    /** Watches these actors while the returned function is not called. */
    register(actorIds: readonly string[]) {
      const id = nextId++;
      registrations.set(id, actorIds);
      sendWatch();
      return () => {
        registrations.delete(id);
        sendWatch();
      };
    },
    /** Tells the server this conversation or thread is open in front while the result is held. */
    view(view: RealtimeView) {
      const id = nextId++;
      views.set(id, view);
      sendViews();
      return () => {
        views.delete(id);
        sendViews();
      };
    },
    setActivity(next: PresenceActivity) {
      if (activity === next) return;
      activity = next;
      void realtime?.setPresenceActivity?.({ activity });
    },
    state: (actorId: string): PresenceState | "unknown" => states.get(actorId) ?? "unknown",
    /** A connection that worked and is now trying again: the moment to say Reconnecting. */
    reconnecting: () => everConnected && status === "connecting",
    /** Whether hints keep the cache current: connected, and synced since the socket became ready. */
    live: () => status === "connected" && fresh,
    /** The cache finished its sync after the socket became ready. */
    synced() {
      if (status !== "connected" || fresh) return;
      fresh = true;
      notify();
    },
    subscribe(listener: Listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    watched,
  };
}

export const presenceHub = createPresenceHub();
