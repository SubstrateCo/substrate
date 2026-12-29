import { realtimeViewLimit, type RealtimeView } from "@substrate/contracts/realtime";

/**
 * What the panes of this window show in front, told to the realtime connection of their workspace.
 * The connection says it again after each reconnect, and the server keeps the viewing leases that
 * reads started alive while it hears from the connection. Panes hold and release by key.
 */
export function createRealtimeViewing() {
  const held = new Map<string, RealtimeView & { organizationId: string }>();
  let target: { organizationId: string | null; send: (views: RealtimeView[]) => void } | undefined;
  function flush() {
    if (!target) return;
    const views = [...held.values()].flatMap(({ organizationId, ...view }) =>
      organizationId === target?.organizationId ? [view] : [],
    );
    target.send(views.slice(0, realtimeViewLimit));
  }
  return {
    /** Tells this connection what is held now and after each change; returns a function that stops. */
    bind(organizationId: string | null, send: (views: RealtimeView[]) => void) {
      const bound = { organizationId, send };
      target = bound;
      flush();
      return () => {
        if (target === bound) target = undefined;
      };
    },
    /** Whether a connection of this workspace can hold views now. */
    isBound: (organizationId: string) => target?.organizationId === organizationId,
    hold(key: string, view: RealtimeView & { organizationId: string }) {
      const previous = held.get(key);
      held.set(key, view);
      const sameConversation =
        previous?.organizationId === view.organizationId &&
        previous.conversationId === view.conversationId;
      if (!sameConversation || previous.threadId !== view.threadId) flush();
    },
    release(key: string) {
      if (held.delete(key)) flush();
    },
  };
}

export const realtimeViewing = createRealtimeViewing();
