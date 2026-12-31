import type { AmbientLevel, Mood } from "../../config/presets.ts";
import type { Ambient } from "../gestures/choreography.ts";
import type { Motion, MotionSpec } from "../gestures/gestures.ts";
import type { Noise } from "../noise.ts";
import type { MoodPose, Pose } from "../pose.ts";
import type { SpringConfig } from "../spring.ts";

export interface OutlineState {
  /**
   * Seconds on the body's own clock. It runs at the tempo of the mood and stops while the
   * avatar is still.
   */
  clock: number;
  /** The pose's `flex`: 0 at rest, about -1 to 1. Moods set it and motions add to it. */
  flex: number;
}

/**
 * A body's version of a mood. It gets the shared pose for the mood and returns the pose to
 * show. `t` is the time in the mood, in seconds.
 */
export type MoodAdjust = (
  shared: Partial<MoodPose>,
  t: number,
  noise: Noise,
  ambient: AmbientLevel,
) => Partial<MoodPose>;

/**
 * How one body moves. Every part is optional: a body without a part uses the shared one.
 */
export interface BodyCharacter {
  /**
   * The outline at a moment, as one radius per profile sample. `base` is the rest outline.
   * When `out` is provided, the implementation may write into it and return it.
   * Without it the outline never moves.
   */
  outline?: (base: readonly number[], state: OutlineState, out?: number[]) => readonly number[];
  /**
   * How fast the body's clock runs in a mood: 1 where a mood is not named. Without it the clock
   * never runs, which suits an outline that reads only `flex`. The clock also stays stopped
   * when ambient is `off`, and while a `subtle` avatar waits.
   */
  tempo?: Partial<Record<Mood, number>>;
  /** This body's version of a motion. */
  motions?: Partial<Record<Motion, MotionSpec>>;
  /** This body's version of a mood. */
  moods?: Partial<Record<Mood, MoodAdjust>>;
  /** What this body does unprompted in a mood, in place of the shared set. */
  ambient?: Partial<Record<Mood, Ambient>>;
  /** How this body's pose channels spring, such as a stiff or a jelly squash. */
  springs?: Partial<Record<keyof Pose, SpringConfig>>;
}
