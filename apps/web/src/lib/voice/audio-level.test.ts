import { audioLevel, smoothAudioLevel } from "./audio-level";
import { expect, test } from "bun:test";

test("the live meter stays flat below the noise floor and scales real audio energy", () => {
  expect(audioLevel(new Float32Array(1024))).toBe(0);
  expect(audioLevel(new Float32Array(1024).fill(0.001))).toBe(0);
  expect(audioLevel(new Float32Array(1024).fill(0.03))).toBeGreaterThan(0.4);
  expect(audioLevel(new Float32Array(1024).fill(1))).toBe(1);
});

test("the envelope responds quickly to speech and settles after silence", () => {
  const attack = smoothAudioLevel(0, 1, 0.035);
  expect(attack).toBeGreaterThan(0.6);
  expect(smoothAudioLevel(1, 0, 0.035)).toBeGreaterThan(0.6);
  expect(smoothAudioLevel(attack, 0, 0.5)).toBeLessThan(0.01);
});
