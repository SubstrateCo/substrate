import { closeSync, constants, existsSync, fstatSync, openSync, writeSync } from "node:fs";

export interface TraceEvent {
  kind: string;
  atMs: number;
  itemId?: string;
  requestId?: string;
  invocationIndex: number;
}

export function createTimeline(turn: {
  timeline?: TraceEvent[];
  turnId?: string;
  session?: string;
  sessionId?: string;
  startedAtMs?: number;
}) {
  const events = (turn.timeline ??= []);
  const started = performance.now();
  const isolated = process.env.EVALS_ISOLATED === "1" && existsSync("/.dockerenv");
  const harness = process.env.EVALS_HARNESS;
  const modelId = process.env.EVALS_MODEL_ID;
  let seq = events.length;

  return {
    event(
      kind: string,
      fields: { itemId?: string; requestId?: string; invocationIndex: number },
    ): void {
      const previous = events.at(-1);
      if (
        kind === "text" &&
        previous?.kind === kind &&
        previous.invocationIndex === fields.invocationIndex
      )
        return;
      const event: TraceEvent = {
        kind,
        atMs: performance.now() - started,
        invocationIndex: fields.invocationIndex,
      };
      if (fields.itemId !== undefined) event.itemId = fields.itemId;
      if (fields.requestId !== undefined) event.requestId = fields.requestId;
      events.push(event);
      seq += 1;
      if (!isolated) return;

      const directory = openSync(
        "/out",
        constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW,
      );
      try {
        const file = openSync(
          `/proc/self/fd/${directory}/timeline.jsonl`,
          constants.O_WRONLY |
            constants.O_APPEND |
            constants.O_CREAT |
            constants.O_NOFOLLOW |
            constants.O_NONBLOCK,
          0o600,
        );
        try {
          const stat = fstatSync(file);
          if (!stat.isFile() || stat.nlink !== 1)
            throw new Error("Timeline output must be a regular, singly-linked file");
          writeSync(
            file,
            `${JSON.stringify({
              ...event,
              turnId: turn.turnId,
              session: turn.session,
              sessionId: turn.sessionId,
              startedAtMs: turn.startedAtMs,
              seq,
              harness,
              modelId,
            })}\n`,
          );
        } finally {
          closeSync(file);
        }
      } finally {
        closeSync(directory);
      }
    },
  };
}
