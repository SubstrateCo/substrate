import {
  emptyMessageSlot,
  type AgentWorkStore,
  type MessageSlot,
  type MessageWorkSource,
} from "@substrate/contracts/agent-work/presentation/conversation/message-work-store";
import type { WorkMood } from "@substrate/contracts/agent-work/presentation/status";

import { createContext, useContext, useSyncExternalStore, type ReactNode } from "react";

/** One pane's agent work: what each message shows, and the pane's composer notice. */
export type ConversationWorkRenderer = MessageWorkSource & {
  work: (message: { id: string; fromAgent: boolean }) => ReactNode;
  status: (messageId: string) => ReactNode;
  badge: (messageId: string) => ReactNode;
  mood: (messageId: string) => WorkMood | null;
  pendingReply: (messageId: string) => boolean;
  /** The composer notice, given the messages on screen now. */
  notice: (visible: ReadonlySet<string>) => ReactNode;
};

export type ConversationWorkStore = AgentWorkStore<ConversationWorkRenderer>;

/** A store, not the renderer, so each message slot subscribes to its own message's work. */
export const ConversationWorkContext = createContext<ConversationWorkStore | null>(null);

/** The messages on screen now. Only the composer notice reads it, so scrolling renders only it. */
export const VisibleMessagesContext = createContext<ReadonlySet<string>>(new Set());

const noSubscription = () => () => {};

export function useWorkRenderer(): ConversationWorkRenderer | null {
  const store = useContext(ConversationWorkContext);
  return useSyncExternalStore(
    store?.subscribeAll ?? noSubscription,
    () => store?.renderer() ?? null,
  );
}

export function useMessageWork(messageId: string): MessageSlot<ConversationWorkRenderer> {
  const store = useContext(ConversationWorkContext);
  return useSyncExternalStore(
    (listener) => store?.subscribe(messageId, listener) ?? (() => {}),
    () => store?.view(messageId) ?? emptyMessageSlot,
  );
}

/** Which messages have an agent reply on its way: work, presence or a queued reply under them. */
export function usePendingAgentReply(): (messageId: string) => boolean {
  const store = useContext(ConversationWorkContext);
  const key = useSyncExternalStore(
    store?.subscribeAll ?? noSubscription,
    () => store?.pendingKey() ?? "",
  );
  const pending = new Set(key ? key.split("\n") : []);
  return (messageId) => pending.has(messageId);
}
