import { useEffect, useLayoutEffect, useRef, useState } from "react";

import { createVoiceRecorder, type RecordingIntent, type RecordingState } from "./voice-recorder";
import { toast } from "sonner";

export function useVoiceRecording({
  maxBytes,
  onRecorded,
  mobilePwa,
  metering = false,
}: {
  maxBytes: number;
  onRecorded: (file: File, intent: RecordingIntent) => void;
  mobilePwa: boolean;
  metering?: boolean;
}) {
  const [phase, setPhase] = useState<RecordingState>("idle");
  const [stream, setStream] = useState<MediaStream | null>(null);
  const [seconds, setSeconds] = useState(0);
  const [audioContext, setAudioContext] = useState<AudioContext | null>(null);
  const meter = useRef<AudioContext | null>(null);
  const recorded = useRef(onRecorded);
  useLayoutEffect(() => {
    recorded.current = onRecorded;
  }, [onRecorded]);
  const recorder = useRef<ReturnType<typeof createVoiceRecorder> | null>(null);
  useEffect(() => {
    const controller = createVoiceRecorder({
      maxBytes,
      changed: (phase) => {
        setPhase(phase);
        if (phase === "starting") setSeconds(0);
      },
      streamChanged: (stream) => {
        setStream(stream);
        if (!stream) {
          const context = meter.current;
          meter.current = null;
          setAudioContext(null);
          void context?.close().catch(() => {});
        }
      },
      recorded: (file, intent) => recorded.current(file, intent),
      interrupted: () => toast.warning("Recording stopped early. Check the audio before sending."),
      failed: (error) => {
        const context = meter.current;
        meter.current = null;
        setAudioContext(null);
        void context?.close().catch(() => {});
        toast.error(error.message);
      },
    });
    recorder.current = controller;
    return () => {
      controller.cancel();
      recorder.current = null;
      const context = meter.current;
      meter.current = null;
      void context?.close().catch(() => {});
    };
  }, [maxBytes]);
  useEffect(() => {
    if (phase !== "recording") return;
    const timer = setInterval(() => setSeconds((value) => value + 1), 1000);
    return () => clearInterval(timer);
  }, [phase]);
  return {
    phase,
    stream,
    seconds,
    audioContext,
    start: () => {
      if (phase !== "idle") return;
      // Resume on the user's tap, before awaiting microphone permission on mobile Safari.
      if (metering && !meter.current) {
        try {
          const context = new AudioContext();
          meter.current = context;
          setAudioContext(context);
          void context.resume().catch(() => {});
        } catch {
          setAudioContext(null);
        }
      }
      return recorder.current?.start({ mobilePwa });
    },
    stop: (intent: RecordingIntent = "preview") => recorder.current?.stop(intent),
    cancel: () => {
      recorder.current?.cancel();
      const context = meter.current;
      meter.current = null;
      setAudioContext(null);
      void context?.close().catch(() => {});
    },
  };
}
export type VoiceRecording = ReturnType<typeof useVoiceRecording>;
