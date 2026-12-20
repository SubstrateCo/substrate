import { useEffect, useRef } from "react";

import { useMediaQuery } from "@/hooks/media/use-media-query";
import { audioLevel, smoothAudioLevel } from "@/lib/voice/audio-level";

export function RecordingWaveform({
  stream,
  audioContext,
}: {
  stream: MediaStream | null;
  audioContext: AudioContext | null;
}) {
  const canvas = useRef<HTMLCanvasElement | null>(null);
  const reducedMotion = useMediaQuery("(prefers-reduced-motion: reduce)");
  useEffect(() => {
    const element = canvas.current;
    const drawing = element?.getContext("2d");
    if (!element || !drawing) return;
    const history = new Float32Array(180);
    let index = 0;
    let width = 0;
    let height = 0;
    let color = "";
    let frame = 0;
    let last = 0;
    let level = 0;
    let source: MediaStreamAudioSourceNode | undefined;
    let analyser: AnalyserNode | undefined;
    const samples = new Float32Array(1024);
    const draw = () => {
      drawing.clearRect(0, 0, width, height);
      drawing.strokeStyle = color;
      drawing.lineWidth = 2;
      drawing.lineCap = "round";
      drawing.beginPath();
      const count = Math.min(history.length, Math.max(1, Math.floor(width / 4)));
      for (let i = 0; i < count; i++) {
        const amplitude = Math.max(
          0.5,
          history[(index - count + i + history.length) % history.length]! * height * 0.45,
        );
        const x = 2 + (i * (width - 4)) / Math.max(1, count - 1);
        drawing.moveTo(x, height / 2 - amplitude);
        drawing.lineTo(x, height / 2 + amplitude);
      }
      drawing.stroke();
    };
    const resize = () => {
      const bounds = element.getBoundingClientRect();
      width = bounds.width;
      height = bounds.height;
      const scale = window.devicePixelRatio || 1;
      element.width = Math.round(width * scale);
      element.height = Math.round(height * scale);
      drawing.setTransform(scale, 0, 0, scale, 0, 0);
      color = getComputedStyle(element).color;
      draw();
    };
    const observer = new ResizeObserver(resize);
    observer.observe(element);
    resize();
    // Metering is optional. Failure must not interrupt the recorder's independent stream.
    if (stream && audioContext && !reducedMotion) {
      try {
        source = audioContext.createMediaStreamSource(stream);
        analyser = audioContext.createAnalyser();
        analyser.fftSize = samples.length;
        source.connect(analyser);
      } catch {
        analyser = undefined;
      }
    }
    const tick = (now: number) => {
      if (now - last >= 1000 / 30) {
        const elapsed = last ? Math.min(0.1, (now - last) / 1000) : 1 / 30;
        last = now;
        analyser?.getFloatTimeDomainData(samples);
        level = smoothAudioLevel(level, audioLevel(samples), elapsed);
        history[index] = level < 0.005 ? 0 : level;
        index = (index + 1) % history.length;
        draw();
      }
      frame = requestAnimationFrame(tick);
    };
    const visibility = () => {
      cancelAnimationFrame(frame);
      last = 0;
      if (!document.hidden && analyser) frame = requestAnimationFrame(tick);
    };
    document.addEventListener("visibilitychange", visibility);
    visibility();
    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener("visibilitychange", visibility);
      observer.disconnect();
      source?.disconnect();
      analyser?.disconnect();
    };
  }, [stream, audioContext, reducedMotion]);
  return <canvas ref={canvas} aria-hidden="true" className="h-8 w-full text-primary" />;
}
