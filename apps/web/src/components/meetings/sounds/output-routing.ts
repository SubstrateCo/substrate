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

export function createOutputRouting(onChange: () => void) {
  let requestedDeviceId = "";
  let target: AudioSink | null | undefined;
  let status: MeetingOutputStatus = "default";
  let revision = 0;
  let disposed = false;
  let queue: Promise<void> = Promise.resolve();

  function update(next: MeetingOutputStatus) {
    if (status === next) return;
    status = next;
    onChange();
  }

  function isCurrent(request: number) {
    return !disposed && revision === request;
  }

  function setOutputDevice(deviceId: string): Promise<MeetingOutputStatus> {
    if (disposed) return Promise.resolve("disposed");
    requestedDeviceId = deviceId;
    const request = ++revision;
    const sink = target;
    if (sink === undefined) {
      update(deviceId ? "pending" : "default");
      return Promise.resolve(status);
    }
    if (sink === null) {
      update(deviceId ? "unsupported" : "default");
      return Promise.resolve(status);
    }
    update("pending");
    // Serialize device changes: an older browser operation must finish before
    // the latest preference is applied, even when its result is no longer useful.
    queue = queue.then(async () => {
      if (!isCurrent(request)) return;
      try {
        await sink.setSinkId(deviceId);
        if (isCurrent(request)) update(deviceId ? "ready" : "default");
      } catch (error) {
        if (!isCurrent(request)) return;
        try {
          await sink.setSinkId("");
          if (!isCurrent(request)) return;
          const denied =
            error instanceof Error &&
            (error.name === "NotAllowedError" || error.name === "SecurityError");
          update(denied ? "denied" : "failed");
        } catch {
          if (isCurrent(request)) update("unavailable");
        }
      }
    });
    return queue.then(() => status);
  }

  return {
    setOutputDevice,
    getOutputStatus: () => status,
    attach(sink: AudioSink | null) {
      if (disposed) return Promise.resolve<MeetingOutputStatus>("disposed");
      target = sink;
      return setOutputDevice(requestedDeviceId);
    },
    dispose() {
      disposed = true;
      revision++;
      requestedDeviceId = "";
      target = undefined;
      update("disposed");
    },
  };
}
