import {
  createContext,
  useContext,
  useLayoutEffect,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";

import {
  createAgentWorkStore,
  emptyMessageSlot,
  type AgentWorkStore,
  type MessageSlot,
  type MessageWork,
} from "./agent-work-store";

export type AgentWorkRenderer = {
  forMessages: (messageIds: ReadonlySet<string>, threadId: string | null) => AgentWorkRenderer;
  work: (message: { id: string; fromAgent: boolean }) => ReactNode;
  status: (messageId: string) => ReactNode;
  /** The messages with a pending agent reply, one ID per line, sorted. */
  pendingKey: string;
  /** What one message's slots show; a slot renders again only when its part changes. */
  view: (messageId: string) => MessageWork;
};

/** A store, not the renderer, so each message slot subscribes to its own message's work. */
export const AgentWorkContext = createContext<AgentWorkStore | null>(null);
export const AgentWorkHeaderContext = createContext<
  ((threadId: string | null) => ReactNode) | null
>(null);

const noSubscription = () => () => {};

export function useAgentWorkStore(renderer: AgentWorkRenderer | null) {
  const [store] = useState(() => createAgentWorkStore(renderer));
  useLayoutEffect(() => store.set(renderer), [store, renderer]);
  return store;
}

/** The current renderer; the caller renders again on every agent-work change. */
export function useAgentWorkRenderer(): AgentWorkRenderer | null {
  const store = useContext(AgentWorkContext);
  return useSyncExternalStore(
    store?.subscribeAll ?? noSubscription,
    () => store?.renderer() ?? null,
  );
}

/** One message's work. The caller renders again only when that message's work changes. */
export function useMessageWork(messageId: string): MessageSlot {
  const store = useContext(AgentWorkContext);
  return useSyncExternalStore(
    (listener) => store?.subscribe(messageId, listener) ?? (() => {}),
    () => store?.view(messageId) ?? emptyMessageSlot,
  );
}

export function usePendingAgentReply(): (messageId: string) => boolean {
  const store = useContext(AgentWorkContext);
  const key = useSyncExternalStore(
    store?.subscribeAll ?? noSubscription,
    () => store?.pendingKey() ?? "",
  );
  const pending = new Set(key ? key.split("\n") : []);
  return (messageId) => pending.has(messageId);
}
