export type RecordingState = "idle" | "starting" | "recording" | "stopping";
export type RecordingIntent = "preview" | "send";
type Recording = {
  stream?: MediaStream;
  recorder?: MediaRecorder;
  cancelled: boolean;
  intent: RecordingIntent;
  exposed?: boolean;
  interrupted?: boolean;
  releaseScreen?: () => void;
};

function keepScreenAwake(interrupt: () => void) {
  const visibilityChanged = () => {
    if (document.hidden) interrupt();
  };
  document.addEventListener("visibilitychange", visibilityChanged);
  window.addEventListener("pagehide", interrupt);
  // A phone can deny the lock or grant it after recording has already stopped.
  // oxlint-disable-next-line typescript/no-unnecessary-condition -- Some browsers lack the Wake Lock API despite the DOM types.
  const lock = navigator.wakeLock?.request("screen").catch(() => undefined);
  return () => {
    document.removeEventListener("visibilitychange", visibilityChanged);
    window.removeEventListener("pagehide", interrupt);
    // oxlint-disable-next-line typescript/no-unnecessary-condition -- No request exists when the browser lacks the Wake Lock API.
    void lock?.then((sentinel) => sentinel?.release()).catch(() => {});
  };
}

function makeMediaRecorder(stream: MediaStream) {
  const mimeType = ["audio/webm;codecs=opus", "audio/mp4", "audio/ogg;codecs=opus"].find((type) =>
    MediaRecorder.isTypeSupported(type),
  );
  return new MediaRecorder(stream, mimeType ? { mimeType } : undefined);
}

export function createVoiceRecorder(options: {
  maxBytes: number;
  changed: (state: RecordingState) => void;
  recorded: (file: File, intent: RecordingIntent) => void;
  interrupted?: () => void;
  streamChanged?: (stream: MediaStream | null) => void;
  failed: (error: Error) => void;
  getStream?: () => Promise<MediaStream>;
  makeRecorder?: (stream: MediaStream) => MediaRecorder;
}) {
  let active: Recording | undefined;
  const release = (current: Recording) => {
    current.releaseScreen?.();
    current.releaseScreen = undefined;
    const stream = current.stream;
    current.stream = undefined;
    if (current.exposed) {
      current.exposed = false;
      options.streamChanged?.(null);
    }
    stream?.getTracks().forEach((track) => track.stop());
  };
  const cancel = () => {
    const current = active;
    active = undefined;
    if (current) {
      current.cancelled = true;
      if (current.recorder && current.recorder.state !== "inactive") current.recorder.stop();
      release(current);
    }
    options.changed("idle");
  };
  const stop = (intent: RecordingIntent = "preview") => {
    if (active?.recorder?.state !== "recording") return;
    active.intent = intent;
    options.changed("stopping");
    active.recorder.stop();
    release(active);
  };
  return {
    cancel,
    stop,
    async start({ mobilePwa = false } = {}) {
      if (active) return;
      const current: Recording = { cancelled: false, intent: "preview" };
      active = current;
      options.changed("starting");
      try {
        current.stream = await (options.getStream?.() ??
          navigator.mediaDevices.getUserMedia({ audio: true }));
        if (active !== current) {
          release(current);
          return;
        }
        const tracks = current.stream.getAudioTracks();
        if (
          (mobilePwa && document.hidden) ||
          tracks.some((track) => track.muted || track.readyState === "ended")
        ) {
          cancel();
          options.failed(new Error("Recording was interrupted. Please try again."));
          return;
        }
        const recorder = (options.makeRecorder ?? makeMediaRecorder)(current.stream);
        current.recorder = recorder;
        const chunks: Blob[] = [];
        let size = 0;
        recorder.ondataavailable = (event) => {
          if (current.cancelled || !event.data.size) return;
          size += event.data.size;
          if (size > options.maxBytes) {
            cancel();
            options.failed(new Error("The voice note is too large. Record a shorter note."));
            return;
          }
          chunks.push(event.data);
        };
        recorder.onerror = () => {
          if (active !== current) return;
          cancel();
          options.failed(new Error("Recording was interrupted. Please try again."));
        };
        recorder.onstop = () => {
          release(current);
          if (active !== current || current.cancelled) return;
          active = undefined;
          options.changed("idle");
          const type = (recorder.mimeType || chunks[0]?.type || "audio/webm").split(";")[0]!.trim();
          let extension = "webm";
          if (type.includes("mp4")) extension = "m4a";
          else if (type.includes("ogg")) extension = "ogg";
          const file = new File(
            chunks,
            `Voice note ${new Date().toISOString().replaceAll(":", "-")}.${extension}`,
            {
              type,
            },
          );
          if (file.size) {
            options.recorded(file, current.intent);
            if (current.interrupted) options.interrupted?.();
          } else options.failed(new Error("No audio was recorded. Please try again."));
        };
        const interrupt = () => {
          if (active !== current || recorder.state !== "recording") return;
          current.interrupted = true;
          stop();
        };
        tracks.forEach((track) => {
          track.onended = interrupt;
          track.onmute = interrupt;
        });
        if (mobilePwa) current.releaseScreen = keepScreenAwake(interrupt);
        recorder.start(1000);
        current.exposed = true;
        options.streamChanged?.(current.stream);
        options.changed("recording");
      } catch (error) {
        release(current);
        if (active !== current) return;
        active = undefined;
        options.changed("idle");
        options.failed(
          new Error(
            error instanceof DOMException && error.name === "NotAllowedError"
              ? "Microphone access is blocked. Allow it in your device or browser settings."
              : "Could not use the microphone. Check that it is connected and available.",
          ),
        );
      }
    },
  };
}
