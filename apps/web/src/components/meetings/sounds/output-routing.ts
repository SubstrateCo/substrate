export type MeetingOutputStatus =
  | "default"
  | "pending"
  | "ready"
  | "unsupported"
  | "denied"
  | "failed"
  | "unavailable"
  | "disposed";

export interface AudioSink {
  setSinkId: (deviceId: string) => Promise<void>;
}

export function asAudioSink(target: AudioContext | HTMLAudioElement): AudioSink | null {
  // oxlint-disable-next-line deslop/no-runtime-typeof -- Output device routing is an optional browser capability.
  return "setSinkId" in target && typeof target.setSinkId === "function"
    ? { setSinkId: (id) => target.setSinkId(id) }
    : null;
}

export async function applyAudioSink(
  sink: AudioSink | null,
  deviceId: string,
  isCurrent?: () => boolean,
): Promise<MeetingOutputStatus | null> {
  if (!sink) return deviceId ? "unsupported" : "default";
  try {
    await sink.setSinkId(deviceId);
    if (isCurrent && !isCurrent()) return null;
    return deviceId ? "ready" : "default";
  } catch (error) {
    if (isCurrent && !isCurrent()) return null;
    try {
      await sink.setSinkId("");
      if (isCurrent && !isCurrent()) return null;
      const denied =
        error instanceof Error &&
        (error.name === "NotAllowedError" || error.name === "SecurityError");
      return denied ? "denied" : "failed";
    } catch {
      return isCurrent && !isCurrent() ? null : "unavailable";
    }
  }
}

export function createOutputRouting(onChange: () => void) {
  let requested = "";
  let target: AudioSink | null | undefined;
  let status: MeetingOutputStatus = "default";
  let revision = 0;
  let disposed = false;
  let queue = Promise.resolve();
  const update = (next: MeetingOutputStatus) => {
    if (status === next) return;
    status = next;
    onChange();
  };
  const isCurrent = (req: number) => !disposed && revision === req;
  function setOutputDevice(deviceId: string): Promise<MeetingOutputStatus> {
    if (disposed) return Promise.resolve("disposed");
    requested = deviceId;
    const req = ++revision;
    if (!target) {
      const unresolved: MeetingOutputStatus = target === null ? "unsupported" : "pending";
      update(deviceId ? unresolved : "default");
      return Promise.resolve(status);
    }
    const sink = target;
    update("pending");
    queue = queue.then(async () => {
      if (!isCurrent(req)) return;
      const next = await applyAudioSink(sink, deviceId, () => isCurrent(req));
      if (next) update(next);
    });
    return queue.then(() => status);
  }
  return {
    setOutputDevice,
    getOutputStatus: () => status,
    attach(sink: AudioSink | null) {
      if (disposed) return Promise.resolve<MeetingOutputStatus>("disposed");
      target = sink;
      return setOutputDevice(requested);
    },
    dispose() {
      disposed = true;
      revision++;
      requested = "";
      target = undefined;
      update("disposed");
    },
  };
}
