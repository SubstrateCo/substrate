import { seededRandom } from "../../config/generate.ts";
import type { AmbientLevel } from "../../config/presets.ts";
import { AvatarController } from "../controller.ts";
import type { Frame } from "../frame/frame.ts";
import { LumenMotion, type LumenFragment } from "./lumen.ts";
import { expect, test } from "bun:test";

// Pins the exact output of Lumen motion. A change that alters any number, even in its last bit,
// or any path string fails here: performance work must keep this sequence unchanged.

/** Lumen fragments and avatar frames, down to their number, path string and flag fields. */
type SampleValue =
  | LumenFragment
  | Frame
  | readonly SampleValue[]
  | number
  | string
  | boolean
  | null
  | undefined;

/** Writes every number by its IEEE-754 bits, so -0, NaN and the last bit all count. */
function canonical(value: SampleValue): string {
  // oxlint-disable-next-line deslop/no-runtime-typeof -- A sample mixes numbers, path strings, flags, arrays and records, and each needs its own exact encoding.
  switch (typeof value) {
    case "number": {
      const bits = new DataView(new ArrayBuffer(8));
      bits.setFloat64(0, value);
      return `n${bits.getBigUint64(0).toString(16)}`;
    }
    case "string":
      return JSON.stringify(value);
    case "object":
      if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
      if (value)
        return `{${Object.entries(value)
          .map(([key, entry]) => `${key}:${canonical(entry)}`)
          .join(",")}}`;
      return String(value);
    case "boolean":
    case "undefined":
    case "bigint":
    case "function":
    case "symbol":
      return String(value);
  }
}

function sequenceHash(samples: readonly SampleValue[]): string {
  return Bun.hash(samples.map(canonical).join("\n")).toString(16);
}

type Step = { now: number; ambient?: AmbientLevel; play?: boolean; enter?: boolean };

function steps(from: number, to: number, step: number): Step[] {
  const out: Step[] = [];
  for (let now = from; now <= to; now += step) out.push({ now });
  return out;
}

function irregular(seed: number): Step[] {
  const random = seededRandom(seed);
  const out: Step[] = [];
  for (let now = 0; now <= 30000; now += 1 + Math.floor(random() * 200)) out.push({ now });
  return out;
}

const SCENARIOS = {
  "8ms": steps(0, 6000, 8),
  "16ms": steps(0, 8000, 16),
  "160ms": steps(0, 60000, 160),
  irregular: irregular(3),
  // A long gap, then the same instant sampled again before time moves on.
  "gap and repeat": [
    ...steps(0, 4000, 16),
    { now: 34000 },
    { now: 34000 },
    { now: 34000 },
    ...steps(34016, 38000, 16),
  ],
  // Ambient changes, requested formations and a re-entry.
  "ambient, tricks and enter": [
    ...steps(0, 3000, 32),
    ...steps(3032, 5000, 32).map((step) => ({ ...step, ambient: "subtle" as const })),
    ...steps(5032, 7000, 32).map((step) => ({ ...step, ambient: "off" as const })),
    { now: 7032, play: true },
    ...steps(7064, 17000, 64),
    { now: 17064, play: true },
    ...steps(17128, 20000, 64),
    { now: 20064, enter: true },
    ...steps(20096, 24000, 32),
  ],
} satisfies Record<string, Step[]>;

function run(seed: number, scenario: Step[], live: boolean): LumenFragment[][] {
  const motion = new LumenMotion(seed % 7, seededRandom(seed));
  return scenario.map((step) => {
    if (step.enter) motion.enter();
    if (step.play) motion.play(step.now);
    return motion.sample(step.now, step.ambient ?? "lively", live, true);
  });
}

// Each hash covers a live and a static start of one seed. The controller hash was recorded
// before any performance change; the per-seed hashes come from the same run in which the code
// still reproduced the per-scenario hashes recorded before that change.
const EXPECTED = new Map([
  ["8ms/1", "5bca4fc5de24af84"],
  ["8ms/7", "91bec75dc686c595"],
  ["8ms/19", "b7630730d4d6d50e"],
  ["16ms/1", "5171de0457ea82fd"],
  ["16ms/7", "15bc503d8dce8816"],
  ["16ms/19", "aaa452f873b0cf8a"],
  ["160ms/1", "840e278ab0303671"],
  ["160ms/7", "71d2ff22742a7be1"],
  ["160ms/19", "69a19d496129e4e0"],
  ["irregular/1", "71c0720ec330fa7f"],
  ["irregular/7", "e4ff31c434e2ae1c"],
  ["irregular/19", "630fc6820879be8"],
  ["gap and repeat/1", "44b0d46c96fdefe3"],
  ["gap and repeat/7", "434c091da4c06408"],
  ["gap and repeat/19", "e799cd4fc1bdce8c"],
  ["ambient, tricks and enter/1", "90cf991b0a87ebf"],
  ["ambient, tricks and enter/7", "6291d558122b4ec2"],
  ["ambient, tricks and enter/19", "83c695848ddf529a"],
  ["controller", "4d0537cbad87efd1"],
]);

// One test per scenario and seed keeps each test well inside the timeout.
for (const [name, scenario] of Object.entries(SCENARIOS))
  for (const seed of [1, 7, 19])
    test(`Lumen samples keep their exact sequence: ${name}, seed ${seed}`, () => {
      const samples = [...run(seed, scenario, true), ...run(seed, scenario, false)];
      expect(sequenceHash(samples)).toBe(EXPECTED.get(`${name}/${seed}`)!);
    });

test("Lumen frames keep their exact sequence through a pause and a resume", () => {
  const frames = [];
  for (const world of ["space", "floor"] as const) {
    const avatar = new AvatarController(
      5,
      {
        mood: "waiting",
        body: "lumen",
        eyes: "round",
        world,
        ambient: "lively",
        sleepAfter: 0,
        drowsyFor: 0,
        speaking: false,
        level: null,
      },
      0,
      seededRandom(5),
    );
    const env = { lastActivity: 0, look: null };
    for (let now = 0; now <= 8000; now += 40) frames.push(avatar.frame(now, env));
    frames.push(avatar.still(8004, env), avatar.still(20000, env));
    for (let now = 20004; now <= 26000; now += 40) frames.push(avatar.frame(now, env));
    avatar.play("orbit", 26000);
    for (let now = 26040; now <= 40000; now += 160) frames.push(avatar.frame(now, env));
  }
  expect(sequenceHash(frames)).toBe(EXPECTED.get("controller")!);
});

test("a known Lumen sample keeps its exact values", () => {
  const sample = run(1, steps(0, 4000, 16), true).at(-1)!;
  expect(sample.map((fragment) => fragment.id)).toEqual(EXPLICIT.ids);
  expect(sample[0]!.center).toEqual(EXPLICIT.center);
  expect(sample[0]!.body).toBe(EXPLICIT.body);
  expect(sample[0]!.vertices.slice(0, 3)).toEqual(EXPLICIT.vertices);
});

const EXPLICIT = {
  ids: [0, 1, 2],
  center: { x: -3.4316614887523578, y: -18.945946897258313, z: -10.64306326171568 },
  body: "M-10.17 -18.28L-10.17 -18.28Q-10.31 -18.97 -10.26 -19.14L-10.02 -19.89Q-9.97 -20.06 -9.03 -20.57L-5.02 -22.76Q-4.08 -23.27 -3.04 -23.09L1.41 -22.35Q2.45 -22.17 2.56 -22.03L3.05 -21.41Q3.16 -21.27 3.22 -20.56L3.5 -17.55Q3.56 -16.84 3.52 -16.67L3.34 -15.95Q3.3 -15.78 2.38 -15.31L-1.53 -13.3Q-2.45 -12.83 -3.46 -12.97L-7.77 -13.58Q-8.78 -13.72 -8.88 -13.87L-9.31 -14.48Q-9.41 -14.63 -9.55 -15.32Z",
  vertices: [
    { x: -4.08, y: -23.27 },
    { x: 2.45, y: -22.17 },
    { x: 2.85, y: -18.05 },
  ],
};
