import { EYE_STYLES, type EyeStyle } from "../config/presets.ts";
import type { ControllerInput } from "./controller.ts";
import * as frames from "./frame/frame.ts";
import { spyOn } from "bun:test";

export const INPUT: Readonly<ControllerInput> = {
  mood: "listening",
  body: "circle",
  eyes: "round",
  world: "floor",
  ambient: "off",
  sleepAfter: 0,
  drowsyFor: 0,
  speaking: false,
  level: null,
};
export const ENV = { lastActivity: 0, look: null } as const;

export interface EyeStyleFrames {
  /**
   * The frame each of `styles` shows at the instant the controller returned `frame`.
   * Throws when `frame` is not the frame the controller just built, such as the stored
   * frame that `still()` or the first frame after a resume returns.
   */
  render(
    frame: frames.Frame,
    styles?: readonly EyeStyle[],
  ): { eyes: EyeStyle; frame: frames.Frame }[];
  restore(): void;
}

/**
 * Lets one controller run stand for every eye style.
 *
 * The controller reads its eye style only to pass it to `buildFrame`: its motion,
 * timing and randomness never depend on it (test-support.test.ts checks this). So
 * the frame that an avatar with another eye style shows at the same instant is
 * `buildFrame` of the same input with only `eyes` changed. Call `restore()` when done.
 */
export function eyeStyleFrames(): EyeStyleFrames {
  const buildFrame = frames.buildFrame;
  let last: { input: frames.FrameInput; built: frames.Frame } | null = null;
  const spy = spyOn(frames, "buildFrame").mockImplementation((input) => {
    const built = buildFrame(input);
    last = { input, built };
    return built;
  });
  return {
    render(frame, styles = EYE_STYLES) {
      if (!last) throw new Error("The controller has not built a frame yet.");
      if (frame !== last.built)
        throw new Error("This frame is not the one the controller just built.");
      const { input } = last;
      return styles.map((eyes) => ({ eyes, frame: buildFrame({ ...input, eyes }) }));
    },
    restore: () => spy.mockRestore(),
  };
}

export type FrameMatrix = [a: number, b: number, c: number, d: number, e: number, f: number];

const TRANSFORM =
  /^translate\(([-\d.]+) ([-\d.]+)\) rotate\(([-\d.]+)\) translate\(0 ([-\d.]+)\) scale\(([-\d.]+) ([-\d.]+)\) translate\(0 ([-\d.]+)\)$/;

/** Evaluates a frame's emitted SVG transform attribute into its 2D affine matrix. */
export function frameMatrix(frame: frames.Frame): FrameMatrix {
  const match = TRANSFORM.exec(frame.transform);
  if (!match) return [Number.NaN, Number.NaN, Number.NaN, Number.NaN, Number.NaN, Number.NaN];
  const tx = Number(match[1]);
  const ty = Number(match[2]);
  const degrees = Number(match[3]);
  const pivot = Number(match[4]);
  const sx = Number(match[5]);
  const sy = Number(match[6]);
  const finalY = Number(match[7]);
  const rad = (degrees * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const c = -sin * sy;
  const d = cos * sy;
  return [
    cos * sx,
    sin === 0 ? 0 : sin * sx,
    c === 0 ? 0 : c,
    d,
    c * finalY + (-sin * pivot + tx),
    d * finalY + (cos * pivot + ty),
  ];
}

const NUMBER = /-?\d+(?:\.\d+)?/g;

/** Bounding box and center of an eye's emitted SVG path. */
export function eyeBounds(eye: frames.EyeFrame) {
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  NUMBER.lastIndex = 0;
  let index = 0;
  for (let match = NUMBER.exec(eye.d); match; match = NUMBER.exec(eye.d)) {
    const value = Number(match[0]);
    if (index % 2 === 0) {
      if (value < minX) minX = value;
      if (value > maxX) maxX = value;
    } else {
      if (value < minY) minY = value;
      if (value > maxY) maxY = value;
    }
    index++;
  }
  return {
    cx: (minX + maxX) / 2,
    cy: (minY + maxY) / 2,
    width: maxX - minX,
    height: maxY - minY,
  };
}

/** The largest absolute coordinate in an SVG path, or NaN for a path without numbers. */
export function pathExtent(path: string): number {
  let extent = Number.NaN;
  NUMBER.lastIndex = 0;
  for (let match = NUMBER.exec(path); match; match = NUMBER.exec(path)) {
    const value = Math.abs(Number(match[0]));
    if (!(value <= extent)) extent = value;
  }
  return extent;
}

/** Collects failed checks so a long sweep asserts once, with every failure named. */
export class Violations {
  readonly list: string[] = [];

  check(ok: boolean, message: () => string): void {
    if (!ok) this.list.push(message());
  }
}
