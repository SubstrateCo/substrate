import { isolateContext } from "./fixtures";
import type { Page } from "@playwright/test";

export async function syntheticMicrophone(page: Page) {
  isolateContext(page);
  await page.addInitScript(() => {
    // oxlint-disable-next-line typescript/unbound-method -- Called below with the same recorder as its receiver.
    const start = MediaRecorder.prototype.start;
    MediaRecorder.prototype.start = function (timeslice) {
      window.voiceChunkReady = false;
      this.addEventListener("dataavailable", (event) => {
        if (event.data.size) window.voiceChunkReady = true;
      });
      start.call(this, timeslice);
    };
    navigator.mediaDevices.getUserMedia = async () => {
      const context = new AudioContext();
      const tone = context.createOscillator();
      const gain = context.createGain();
      const destination = context.createMediaStreamDestination();
      tone.connect(gain);
      gain.connect(destination);
      [0.01, 0.03, 0.08, 0.2, 0.04, 0.12, 0.02, 0.06].forEach((level, index) =>
        gain.gain.setValueAtTime(level, context.currentTime + index * 0.1),
      );
      window.voiceInputLevel = (level) => {
        gain.gain.cancelScheduledValues(context.currentTime);
        gain.gain.setValueAtTime(level, context.currentTime);
      };
      tone.start();
      await context.resume();
      for (const track of destination.stream.getTracks()) {
        const stop = track.stop.bind(track);
        track.stop = () => {
          stop();
          tone.stop();
          void context.close();
        };
      }
      return destination.stream;
    };
  });
}

export async function standalonePwa(page: Page) {
  isolateContext(page);
  await page.addInitScript(() => {
    const matchMedia = window.matchMedia.bind(window);
    window.matchMedia = (query) => {
      const list = matchMedia(query);
      if (query.includes("display-mode: standalone"))
        Object.defineProperty(list, "matches", { value: true });
      return list;
    };
  });
}

export async function waveformHasSignal(page: Page) {
  return page
    .getByRole("group", { name: "Voice recording", exact: true })
    .locator("canvas")
    .evaluate((canvas: HTMLCanvasElement) => {
      const context = canvas.getContext("2d")!;
      const { data } = context.getImageData(0, 0, canvas.width, canvas.height);
      const padding = 3 * window.devicePixelRatio;
      for (let y = 0; y < canvas.height; y++) {
        if (Math.abs(y - canvas.height / 2) <= padding) continue;
        for (let x = 0; x < canvas.width; x++)
          if (data[(y * canvas.width + x) * 4 + 3]! > 0) return true;
      }
      return false;
    });
}

declare global {
  interface Window {
    voiceChunkReady: boolean;
    voiceInputLevel: (level: number) => void;
  }
}
