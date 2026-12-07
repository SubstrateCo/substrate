import { sameMeetingScope, type MeetingScope } from "@substrate/contracts/meetings/scope";

export interface CallSelection {
  scope: MeetingScope;
  /** The call the person chose to join, such as from a call card or a ring. */
  callId?: string;
}

export type ActiveCall<Session> = CallSelection & {
  session: Session;
  /** Changes with every opened call, so a new call starts with fresh state. */
  key: number;
};

/**
 * The one call this app runs. On the web the call runs in its own window; on a phone it runs
 * behind the app, so the person can leave the call screen and return. A live call stays until the
 * person leaves it: another call cannot replace it.
 */
export function createCallStore<Session>({
  start,
  stop,
}: {
  start: (selection: CallSelection) => Session;
  stop: (session: Session) => void;
}) {
  let active: ActiveCall<Session> | null = null;
  let opened = 0;
  const listeners = new Set<() => void>();
  const emit = () => {
    for (const listener of listeners) listener();
  };
  return {
    get: () => active,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    /** "current" when this scope's call already runs, "busy" when another call runs. */
    open(selection: CallSelection): "opened" | "current" | "busy" {
      if (active) return sameMeetingScope(active.scope, selection.scope) ? "current" : "busy";
      active = { ...selection, session: start(selection), key: ++opened };
      emit();
      return "opened";
    },
    close() {
      if (!active) return;
      const { session } = active;
      active = null;
      stop(session);
      emit();
    },
  };
}

export type CallStore<Session> = ReturnType<typeof createCallStore<Session>>;
