import type { MeetingMediaController } from "../media/controller";

/** Sends one heartbeat at a time and ignores completions after the session stops. */
export function startHeartbeat(
  controller: Pick<MeetingMediaController, "heartbeat">,
  handlers: { onSuccess: () => void; onFailure: (cause: Error, failures: number) => void },
) {
  let stopped = false;
  let busy = false;
  let failures = 0;
  const heartbeat = async () => {
    if (busy) return;
    busy = true;
    try {
      await controller.heartbeat();
      failures = 0;
      if (!stopped) handlers.onSuccess();
    } catch (failure) {
      if (stopped) return;
      handlers.onFailure(
        failure instanceof Error ? failure : new Error("The meeting connection was interrupted."),
        ++failures,
      );
    } finally {
      busy = false;
    }
  };
  const timer = setInterval(() => {
    void heartbeat();
  }, 5_000);
  return () => {
    stopped = true;
    clearInterval(timer);
  };
}
