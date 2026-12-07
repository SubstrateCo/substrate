import type { AgentWorkRenderer } from "./agent-work-context";
import type { WorkMood, WorkTone } from "@/lib/agent-work/status";

/**
 * What a message's agent-work slots show. `status` and `work` list the values their output is
 * built from, so equal lists mean equal output.
 */
export type MessageWork = {
  mood: WorkMood | null;
  badge: WorkTone | null;
  status: readonly unknown[];
  work: readonly unknown[];
};

export const emptyMessageWork: MessageWork = { mood: null, badge: null, status: [], work: [] };

/**
 * A message's work and the renderer that built it. While the work is equal the slot keeps the
 * older renderer, whose output for this message is the same.
 */
export type MessageSlot = MessageWork & { renderer: AgentWorkRenderer | null };

export const emptyMessageSlot: MessageSlot = { ...emptyMessageWork, renderer: null };

const sameList = (a: readonly unknown[], b: readonly unknown[]) =>
  a.length === b.length && a.every((value, index) => Object.is(value, b[index]));

const sameWork = (a: MessageWork, b: MessageWork) =>
  a.mood === b.mood &&
  a.badge === b.badge &&
  sameList(a.status, b.status) &&
  sameList(a.work, b.work);

export type AgentWorkStore = ReturnType<typeof createAgentWorkStore>;

/**
 * Holds the agent-work renderer and gives each message slot its own subscription. A new renderer,
 * after a new message or an agent status update, notifies only the messages whose work changed;
 * whole-renderer readers (the composer notice, the list's pending replies) hear every change.
 */
export function createAgentWorkStore(initial: AgentWorkRenderer | null) {
  let renderer = initial;
  const views = new Map<string, MessageSlot>();
  const listeners = new Map<string, Set<() => void>>();
  const everyone = new Set<() => void>();
  const read = (messageId: string): MessageSlot =>
    renderer ? { ...renderer.view(messageId), renderer } : emptyMessageSlot;
  return {
    renderer: () => renderer,
    pendingKey: () => renderer?.pendingKey ?? "",
    view: (messageId: string) => {
      let view = views.get(messageId);
      if (!view) {
        view = read(messageId);
        views.set(messageId, view);
      }
      return view;
    },
    subscribe: (messageId: string, listener: () => void) => {
      let set = listeners.get(messageId);
      if (!set) {
        set = new Set();
        listeners.set(messageId, set);
      }
      set.add(listener);
      return () => {
        set.delete(listener);
        if (set.size) return;
        listeners.delete(messageId);
        views.delete(messageId);
      };
    },
    subscribeAll: (listener: () => void) => {
      everyone.add(listener);
      return () => {
        everyone.delete(listener);
      };
    },
    set: (next: AgentWorkRenderer | null) => {
      if (next === renderer) return;
      renderer = next;
      const changed: (() => void)[] = [];
      for (const [messageId, before] of views) {
        const set = listeners.get(messageId);
        // A view read before its slot subscribed is read again on its next use.
        if (!set) {
          views.delete(messageId);
          continue;
        }
        const after = read(messageId);
        if (sameWork(before, after)) continue;
        views.set(messageId, after);
        changed.push(...set);
      }
      for (const listener of changed) listener();
      for (const listener of everyone) listener();
    },
  };
}
