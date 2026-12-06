import type {
  RealtimeAPI,
  RealtimeEvent,
  RealtimeReplay,
  RealtimeStatus,
  RealtimeUpdate,
} from "@substrate/contracts/realtime";

const relayChannel = "substrate-realtime-relay";
/** How far back the source keeps the changes it received, for a window that subscribes. */
const relayReplayMs = 30_000;
/** The replay's own limit (`realtimeReplay`). */
const relayReplayLimit = 1_000;

type Change = Extract<RealtimeEvent, { type: "change" }>;

/** How often a relayed window renews its subscription; each renewal is answered. */
const relayRenewMs = 15_000;
/** A subscription the source has not heard renewed for this long has ended. */
const relayLeaseMs = 60_000;
/** A relayed window that heard nothing from the source for this long is not connected. */
const relaySilenceMs = 45_000;

type RelayMessage =
  | { type: "update"; update: RealtimeUpdate }
  /** A relayed window asks for updates, or renews its subscription. */
  | { type: "subscribe"; id: string }
  | { type: "unsubscribe"; id: string }
  /**
   * The source's answer to `subscribe`. `fresh`: the source did not hold this subscription, so
   * the relayed window may have missed updates since it last heard one. `replay`, while the
   * source's socket is connected: every change the source received in the last `coveredMs`
   * before `sentAt` (wall clock, shared by both windows), each `ageMs` before it.
   */
  | {
      type: "state";
      id: string;
      status: RealtimeStatus;
      fresh: boolean;
      sentAt: number;
      replay?: RealtimeReplay;
    };

export interface RelayChannel {
  postMessage(message: RelayMessage): void;
  onmessage: ((event: { data: RelayMessage }) => void) | null;
  close(): void;
}

function openChannel(): RelayChannel {
  const channel = new BroadcastChannel(relayChannel);
  const relay: RelayChannel = {
    onmessage: null,
    postMessage: (message) => channel.postMessage(message),
    close: () => channel.close(),
  };
  channel.onmessage = (event: MessageEvent<RelayMessage>) => relay.onmessage?.(event);
  return relay;
}

/**
 * Forwards the workspace window's realtime updates to meeting windows. It posts only while a
 * meeting window holds a subscription, which the window renews every `relayRenewMs`.
 */
export function createRealtimeRelaySource(
  currentStatus: () => RealtimeStatus,
  { channel = openChannel(), now = Date.now }: { channel?: RelayChannel; now?: () => number } = {},
) {
  const subscribers = new Map<string, number>();
  const subscribed = () => {
    const at = now();
    for (const [id, renewedAt] of subscribers)
      if (at - renewedAt > relayLeaseMs) subscribers.delete(id);
    return subscribers.size > 0;
  };
  // The changes received since the socket's last ready, at most `relayReplayMs` back. It holds
  // every change from `coveredFrom` on; before a ready, or while not connected, nothing is covered.
  let recent: { change: Change; at: number }[] = [];
  let coveredFrom: number | undefined;
  const keep = (at: number) => {
    const from = at - relayReplayMs;
    recent = recent.filter((entry) => entry.at >= from);
    const dropped = recent.length - relayReplayLimit;
    if (dropped <= 0) return;
    // Coverage starts after the newest change that no longer fits.
    if (coveredFrom !== undefined) coveredFrom = Math.max(coveredFrom, recent[dropped - 1]!.at + 1);
    recent = recent.slice(dropped);
  };
  /** What a new window may have missed: the kept changes, while the socket is connected. */
  const replay = (at: number): RealtimeReplay | undefined => {
    if (coveredFrom === undefined || currentStatus() !== "connected") return undefined;
    keep(at);
    const from = Math.max(coveredFrom, at - relayReplayMs);
    return {
      coveredMs: at - from,
      changes: recent.flatMap(({ change, at: received }) =>
        received >= from ? [{ ...change, ageMs: at - received }] : [],
      ),
    };
  };
  channel.onmessage = ({ data }) => {
    if (data.type === "unsubscribe") subscribers.delete(data.id);
    if (data.type !== "subscribe") return;
    subscribed();
    const fresh = !subscribers.has(data.id);
    const at = now();
    subscribers.set(data.id, at);
    const answer: Extract<RelayMessage, { type: "state" }> = {
      type: "state",
      id: data.id,
      status: currentStatus(),
      fresh,
      sentAt: at,
    };
    const missed = fresh ? replay(at) : undefined;
    if (missed) answer.replay = missed;
    channel.postMessage(answer);
  };
  return {
    send(update: RealtimeUpdate) {
      const at = now();
      if (update.type === "ready") {
        recent = [];
        coveredFrom = at;
      } else if (update.type === "status" && update.status !== "connected") {
        recent = [];
        coveredFrom = undefined;
      } else if (update.type === "change") {
        recent.push({ change: update, at });
        keep(at);
      }
      if (subscribed()) channel.postMessage({ type: "update", update });
    },
    close: () => channel.close(),
  };
}

/**
 * Receives realtime updates from the workspace window. The desktop app keeps one native realtime
 * connection, owned by the workspace window, so the meeting window does not open its own.
 *
 * A source answer that is `fresh` while connected yields a `ready` with the source's replay: the
 * first one makes the window's cache read only what the replay cannot prove current (usually
 * nothing: the window's own first reads count), and a later one (after the source dropped the
 * subscription, or reloaded) makes it resync. Hearing nothing from the source for
 * `relaySilenceMs` reports `disconnected`, so the window falls back to its own polls.
 */
export function createRelayedRealtime({
  channel = openChannel(),
  now = Date.now,
  schedule = (callback, delay) => setInterval(callback, delay),
  cancel = (timer) => clearInterval(timer),
  id = crypto.randomUUID(),
  page = window,
}: {
  channel?: RelayChannel;
  now?: () => number;
  schedule?: (callback: () => void, delay: number) => ReturnType<typeof setInterval>;
  cancel?: (timer: ReturnType<typeof setInterval>) => void;
  id?: string;
  /** Where `pagehide` ends the subscription when the window closes without unmounting. */
  page?: Pick<Window, "addEventListener" | "removeEventListener">;
} = {}): RealtimeAPI {
  const listeners = new Set<(event: RealtimeUpdate) => void>();
  const emit = (event: RealtimeUpdate) => {
    for (const listener of listeners) listener(event);
  };
  let heardAt = 0;
  let silent = false;
  let timer: ReturnType<typeof setInterval> | undefined;
  channel.onmessage = ({ data }) => {
    if (data.type === "update") {
      heardAt = now();
      emit(data.update);
      return;
    }
    if (data.type !== "state" || data.id !== id) return;
    // Only an answer ends a silence: it reports the source's status again.
    const wasSilent = silent;
    heardAt = now();
    silent = false;
    if (!data.fresh && !wasSilent) return;
    emit({ type: "status", status: data.status });
    if (data.status !== "connected") return;
    // Updates may have been missed. The source's replay proves current every read that started
    // within its coverage, except those its changes touch; the cache reads the rest. Ages grow by
    // the time the answer took to arrive.
    const ready: Extract<RealtimeUpdate, { type: "ready" }> = { version: 1, type: "ready" };
    const shift = Math.max(0, now() - data.sentAt);
    if (data.replay && !wasSilent)
      ready.replay = {
        coveredMs: data.replay.coveredMs + shift,
        changes: data.replay.changes.map((change) => ({ ...change, ageMs: change.ageMs + shift })),
      };
    emit(ready);
  };
  const subscribe = () => channel.postMessage({ type: "subscribe", id });
  const renew = () => {
    if (!silent && now() - heardAt > relaySilenceMs) {
      silent = true;
      emit({ type: "status", status: "disconnected" });
    }
    subscribe();
  };
  const unsubscribe = () => channel.postMessage({ type: "unsubscribe", id });
  return {
    onEvent(callback) {
      listeners.add(callback);
      return () => {
        listeners.delete(callback);
      };
    },
    async connect() {
      page.addEventListener("pagehide", unsubscribe);
      heardAt = now();
      subscribe();
      timer ??= schedule(renew, relayRenewMs);
    },
    async disconnect() {
      page.removeEventListener("pagehide", unsubscribe);
      if (timer !== undefined) cancel(timer);
      timer = undefined;
      unsubscribe();
      channel.close();
    },
  };
}
