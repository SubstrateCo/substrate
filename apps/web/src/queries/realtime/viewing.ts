import { realtimeViewLimit, type RealtimeView } from "@substrate/contracts/realtime";

import type { createReadQueue } from "../messaging/unread/read-queue";

type PaneOwner = ReturnType<typeof createReadQueue>;
type WorkspaceView = RealtimeView & { organizationId: string };

/**
 * What the panes of this window show in front, told to the realtime connection of their workspace.
 * The connection says it again after each reconnect, and the server keeps the viewing leases that
 * reads started alive while it hears from the connection. Panes hold and release by key.
 */
export function createRealtimeViewing() {
  // A replacement pane can hold the same key before the old pane's queued release runs.
  const held = new Map<string, { view: WorkspaceView; owners: Set<PaneOwner> }>();
  let target: { organizationId: string | null; send: (views: RealtimeView[]) => void } | undefined;
  function flush() {
    if (!target) return;
    const views = [...held.values()].flatMap(({ view: { organizationId, ...view } }) =>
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
    hold(key: string, owner: PaneOwner, view: WorkspaceView) {
      const current = held.get(key);
      if (current) {
        current.owners.add(owner);
        return;
      }
      held.set(key, { view, owners: new Set([owner]) });
      flush();
    },
    release(key: string, owner: PaneOwner) {
      const current = held.get(key);
      if (!current?.owners.delete(owner) || current.owners.size) return;
      held.delete(key);
      flush();
    },
  };
}

export const realtimeViewing = createRealtimeViewing();
