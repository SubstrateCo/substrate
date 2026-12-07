import { useState, type ComponentType, type ReactNode } from "react";

import type { Conversation } from "@/features/messaging/types";

/** What agent work adds to a conversation or thread screen. */
export type AgentWorkSlots = {
  /** Work placed under a message: under its outputs, or under its newest source message. */
  below?: (message: { id: string; fromAgent: boolean }) => ReactNode;
  /** The owner's notices above the composer, such as a pending reply. */
  aboveComposer?: ReactNode;
};

/**
 * The messages on screen. It changes as the person scrolls, so it is a store that agent work
 * reads and subscribes to, and a scroll re-renders only what reads it.
 */
export type VisibleMessages = {
  get: () => readonly string[];
  subscribe: (listener: () => void) => () => void;
};

export type AgentWorkMountProps = {
  organizationId: string;
  conversation: Conversation;
  /** Set on a thread screen: the thread's root message. */
  threadId?: string;
  /** The messages the timeline has loaded; work anchors to the newest of them. */
  messageIds: ReadonlySet<string>;
  visibleMessages: VisibleMessages;
  /** Scrolls the timeline to a message. */
  onShowMessage?: (messageId: string) => void;
  children: (slots: AgentWorkSlots) => ReactNode;
};

/**
 * Where the agent-work feature mounts into a conversation. The feature passes its component;
 * without one the screen shows no agent work.
 */
export type AgentWorkMount = ComponentType<AgentWorkMountProps>;

export function useVisibleMessages() {
  const [store] = useState(() => {
    let ids: readonly string[] = [];
    const listeners = new Set<() => void>();
    return {
      get: () => ids,
      subscribe: (listener: () => void) => {
        listeners.add(listener);
        return () => {
          listeners.delete(listener);
        };
      },
      set(next: readonly string[]) {
        if (next.length === ids.length && next.every((id, index) => id === ids[index])) return;
        ids = next;
        listeners.forEach((listener) => listener());
      },
    };
  });
  return store;
}

export function AgentWork({
  mount: Mount,
  children,
  ...props
}: AgentWorkMountProps & { mount?: AgentWorkMount }) {
  if (!Mount) return children({});
  return <Mount {...props}>{children}</Mount>;
}
