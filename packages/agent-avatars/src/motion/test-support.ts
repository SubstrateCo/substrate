import { hashSeed, seededRandom } from "../config/generate.ts";
import { EYE_STYLES, type AvatarBody, type EyeStyle } from "../config/presets.ts";
import * as frames from "./frame/frame.ts";
import { spyOn } from "bun:test";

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

export interface EyeStyleRun {
  /** The eye styles this run renders. Create its controller with the first. */
  styles: readonly EyeStyle[];
  /** The Lumen random source for the controller. */
  lumenRandom?: () => number;
  /** Names the run's Lumen seed in failure messages. */
  label: string;
}

/**
 * The controller runs a sweep over every eye style needs for a body. One run renders
 * every eye style. Lumen motion is random unless seeded, so Lumen gets one run per eye
 * style, each on its own seeded path, as six separate avatars would follow six paths.
 * `key` names the configuration, so each configuration gets its own seeds.
 */
export function eyeStyleRuns(body: AvatarBody, key: string): EyeStyleRun[] {
  if (body !== "lumen") return [{ styles: EYE_STYLES, label: "" }];
  return EYE_STYLES.map((eyes) => {
    const seed = hashSeed(`${key}:${eyes}`);
    return { styles: [eyes], lumenRandom: seededRandom(seed), label: ` (Lumen seed ${seed})` };
  });
}

const NUMBER = /-?\d+(?:\.\d+)?/g;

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
