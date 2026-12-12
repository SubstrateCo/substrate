import { Clock, Duration, Effect, Pull, Schedule } from "effect";

// Each failure arrives from a separate SDK callback. Advance only on that failure.
const automaticRecovery = Schedule.exponential("1 second").pipe(Schedule.upTo({ times: 3 }));
const demandRetry = Schedule.min([Schedule.exponential("1 second"), Schedule.spaced("15 seconds")]);

export function connectionBackoff() {
  const step = Effect.runSync(Schedule.toStep(automaticRecovery));
  return () =>
    Effect.runSync(
      step(Effect.runSync(Clock.currentTimeMillis), undefined).pipe(
        Effect.map(([, delay]) => Duration.toMillis(delay)),
        Pull.catchDone(() => Effect.succeed(undefined)),
      ),
    );
}

export function demandBackoff() {
  const step = Effect.runSync(Schedule.toStep(demandRetry));
  return () => {
    const [, delay] = Effect.runSync(step(Effect.runSync(Clock.currentTimeMillis), undefined));
    return Duration.toMillis(delay);
  };
}
