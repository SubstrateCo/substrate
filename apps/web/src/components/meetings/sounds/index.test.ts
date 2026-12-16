import { createMeetingSoundController } from "./index";
import { afterEach, expect, jest, test } from "bun:test";

interface Voice {
  type: string;
  frequency: { value: number };
  onended: (() => void) | null;
  connect(): void;
  disconnect(): void;
  start(): void;
  stop(): void;
}

class Context {
  static instances: Context[] = [];
  state = "suspended";
  currentTime = 0;
  destination = {};
  onstatechange: (() => void) | null = null;
  sink = "";
  voices: { onended: (() => void) | null }[] = [];
  constructor() {
    Context.instances.push(this);
  }
  async setSinkId(id: string) {
    this.sink = id;
  }
  async resume() {
    this.state = "running";
    this.onstatechange?.();
  }
  async suspend() {
    this.state = "suspended";
    this.onstatechange?.();
  }
  async close() {
    this.state = "closed";
  }
  createOscillator() {
    const voice: Voice = {
      type: "",
      frequency: { value: 0 },
      onended: null,
      connect() {},
      disconnect() {},
      start() {},
      stop() {},
    };
    this.voices.push(voice);
    return voice;
  }
  createGain() {
    return {
      gain: {
        setValueAtTime() {},
        linearRampToValueAtTime() {},
        exponentialRampToValueAtTime() {},
      },
      connect() {},
      disconnect() {},
    };
  }
  finish() {
    for (const voice of this.voices) voice.onended?.();
  }
}

const original = Object.getOwnPropertyDescriptor(globalThis, "AudioContext");
afterEach(() => {
  if (original) Object.defineProperty(globalThis, "AudioContext", original);
  else Reflect.deleteProperty(globalThis, "AudioContext");
  Context.instances = [];
  jest.useRealTimers();
});

test("idle sounds suspend output, then a new ring and final cue reuse the selected speaker", async () => {
  jest.useFakeTimers();
  Object.defineProperty(globalThis, "AudioContext", { configurable: true, value: Context });
  const sounds = createMeetingSoundController();
  await sounds.setOutputDevice("speaker");
  await sounds.activate();
  sounds.setRing({ id: "first", direction: "incoming", expiresAt: Date.now() + 10_000 });
  const context = Context.instances[0]!;
  expect(context.voices).toHaveLength(4);
  context.finish();
  expect(context.state).toBe("suspended");
  expect(sounds.getStatus()).toBe("inactive");
  const statuses: string[] = [];
  const unsubscribe = sounds.subscribe(() => statuses.push(sounds.getStatus()));
  sounds.setRing(null);
  sounds.setRing({ id: "second", direction: "incoming", expiresAt: Date.now() + 10_000 });
  // Drain the output's resume and routing promises, not a wall-clock delay.
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
  expect(context.voices).toHaveLength(8);
  sounds.playEvent("ended", "call-ended");
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
  expect(context.voices).toHaveLength(10);
  expect(context.sink).toBe("speaker");
  context.finish();
  expect(Context.instances.filter((entry) => entry.state === "running")).toHaveLength(0);
  expect(sounds.getStatus()).toBe("inactive");
  expect(statuses).not.toContain("blocked");
  unsubscribe();
  sounds.dispose();
});
