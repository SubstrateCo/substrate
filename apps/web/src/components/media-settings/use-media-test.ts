import { useCallback, useEffect, useRef, useState } from "react";

import { MediaTestSession } from "./media-test-session";
import { mediaAudioConstraints, mediaInputConstraint } from "@/lib/device-preferences/media";

type TestKind = "microphone" | "camera" | "speaker";

// oxlint-disable-next-line deslop/prefer-literal-union -- DOMException.name is an open platform string; unknown names use the generic message.
export function mediaTestError(name: string) {
  if (name === "NotAllowedError" || name === "SecurityError")
    return "Permission is blocked. Allow access in your system or app settings, then try again. You may need to restart the app.";
  if (name === "NotFoundError" || name === "OverconstrainedError")
    return "This device is not available. Connect a device or choose System default.";
  if (name === "NotReadableError" || name === "AbortError")
    return "This device could not start. It may be in use by another app.";
  return "The device test could not start. Check your device and try again.";
}

type TestState =
  | { status: "idle" }
  | { status: "active"; kind: TestKind; stream?: MediaStream }
  | { status: "error"; error: string };

export function useMediaTest() {
  const resources = useRef(new MediaTestSession());
  const [state, setState] = useState<TestState>({ status: "idle" });
  const [level, setLevel] = useState(0);
  const stop = useCallback(() => {
    resources.current.stop();
    setState({ status: "idle" });
    setLevel(0);
  }, []);

  useEffect(() => {
    const session = resources.current;
    return () => session.stop();
  }, []);

  const start = async (kind: TestKind, deviceId: string, noiseSuppression: boolean) => {
    stop();
    const run = resources.current.begin();
    setState({ status: "active", kind });
    try {
      if (kind === "speaker") {
        const context = new AudioContext();
        run.own(() => void context.close());
        const destination = context.createMediaStreamDestination();
        const audio = new Audio();
        audio.srcObject = destination.stream;
        run.own(() => {
          audio.pause();
          audio.srcObject = null;
          destination.stream.getTracks().forEach((track) => track.stop());
        });
        // oxlint-disable-next-line deslop/no-runtime-typeof -- Output routing is an optional browser capability.
        if (typeof audio.setSinkId === "function") await audio.setSinkId(deviceId);
        if (!run.current()) return;
        const tone = context.createOscillator();
        const volume = context.createGain();
        volume.gain.value = 0.08;
        tone.connect(volume).connect(destination);
        tone.frequency.value = 440;
        tone.start();
        run.own(() => tone.stop());
        await context.resume();
        if (!run.current()) return;
        await audio.play();
        if (!run.current()) return;
        const timer = window.setTimeout(stop, 1000);
        run.own(() => window.clearTimeout(timer));
        return;
      }
      const media = await navigator.mediaDevices.getUserMedia(
        kind === "camera"
          ? { video: mediaInputConstraint(deviceId), audio: false }
          : { audio: mediaAudioConstraints(deviceId, noiseSuppression), video: false },
      );
      run.own(() => media.getTracks().forEach((track) => track.stop()));
      if (!run.current()) return;
      media.getTracks().forEach((track) => {
        track.addEventListener("ended", stop);
        run.own(() => track.removeEventListener("ended", stop));
      });
      if (kind === "camera") {
        setState({ status: "active", kind, stream: media });
      } else {
        const context = new AudioContext();
        run.own(() => void context.close());
        const analyser = context.createAnalyser();
        analyser.fftSize = 256;
        context.createMediaStreamSource(media).connect(analyser);
        await context.resume();
        if (!run.current()) return;
        const samples = new Uint8Array(analyser.fftSize);
        let frame = 0;
        const measure = () => {
          if (!run.current()) return;
          analyser.getByteTimeDomainData(samples);
          const power = samples.reduce((sum, sample) => sum + ((sample - 128) / 128) ** 2, 0);
          setLevel(Math.min(100, Math.sqrt(power / samples.length) * 300));
          frame = requestAnimationFrame(measure);
        };
        measure();
        run.own(() => cancelAnimationFrame(frame));
      }
    } catch (cause) {
      if (!run.current()) return;
      stop();
      setState({
        status: "error",
        error: mediaTestError(cause instanceof DOMException ? cause.name : ""),
      });
    }
  };

  return {
    active: state.status === "active" ? state.kind : null,
    stream: (state.status === "active" && state.stream) || null,
    error: state.status === "error" ? state.error : null,
    level,
    start,
    stop,
  };
}
