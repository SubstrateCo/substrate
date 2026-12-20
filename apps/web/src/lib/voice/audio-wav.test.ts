import { encodeMonoWav } from "./audio-wav";
import { expect, test } from "bun:test";

test("Hex input has a mono PCM WAV header and clipped signed 16-bit samples", () => {
  const wav = encodeMonoWav(new Float32Array([-2, -0.5, 0, 0.5, 2]), 16000);
  const view = new DataView(wav.buffer);
  expect(new TextDecoder().decode(wav.slice(0, 4))).toBe("RIFF");
  expect(new TextDecoder().decode(wav.slice(8, 12))).toBe("WAVE");
  expect(view.getUint16(22, true)).toBe(1);
  expect(view.getUint32(24, true)).toBe(16000);
  expect(view.getUint16(34, true)).toBe(16);
  expect(view.getUint32(40, true)).toBe(10);
  expect(Array.from({ length: 5 }, (_, i) => view.getInt16(44 + i * 2, true))).toEqual([
    -32768, -16384, 0, 16384, 32767,
  ]);
});
