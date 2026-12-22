import type { HarnessCommand, HarnessEvent } from "@substrate/contracts/harness-runtime";

interface OpenSession {
  organizationId: string;
  turn?: { turnId: string; generation: number };
  confirmed: boolean;
  pending: number;
}

export function createOpenSessions() {
  const sessions = new Map<string, OpenSession>();
  return {
    empty: () => sessions.size === 0,
    opening(command: Extract<HarnessCommand, { type: "open" }>) {
      const session = sessions.get(command.sessionId);
      if (session) session.pending++;
      else
        sessions.set(command.sessionId, {
          organizationId: command.organizationId,
          confirmed: false,
          pending: 1,
        });
    },
    opened(sessionId: string) {
      const session = sessions.get(sessionId);
      if (!session) return;
      session.pending--;
      session.confirmed = true;
    },
    openFailed(sessionId: string, mayContinue = false) {
      const session = sessions.get(sessionId);
      if (!session) return;
      session.pending--;
      if (!mayContinue && !session.confirmed && !session.pending) sessions.delete(sessionId);
    },
    observe(event: HarnessEvent) {
      const session = sessions.get(event.sessionId);
      if (!session) return;
      if (event.type === "session.closed") {
        // Replacing an epoch closes the previous session before open returns.
        if (session.confirmed && session.pending) {
          session.confirmed = false;
          session.turn = undefined;
        } else sessions.delete(event.sessionId);
      } else if (event.type === "turn.started" && event.turnId !== null)
        session.turn = { turnId: event.turnId, generation: event.generation ?? 0 };
      else if (event.type === "turn.completed" && session.turn?.turnId === event.turnId)
        session.turn = undefined;
    },
    exited(): HarnessEvent[] {
      const events = [...sessions].map(([sessionId, session]): HarnessEvent => ({
        type: "session.closed",
        reason: "worker_exited",
        sessionId,
        organizationId: session.organizationId,
        turnId: session.turn?.turnId ?? null,
        generation: session.turn?.generation ?? null,
        timestamp: Date.now(),
      }));
      sessions.clear();
      return events;
    },
  };
}
