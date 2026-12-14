import { seededRandom } from "../../config/generate.ts";
import { BODIES, WORLDS } from "../../config/presets.ts";
import { bodyGeometry } from "../../geometry/bodies.ts";
import { AvatarController, type ControllerInput } from "../controller.ts";
import { BODY_RADIUS } from "../frame/frame.ts";
import { eyeStyleRuns, type EyeStyleRun, Violations } from "../test-support.ts";
import { LumenMotion } from "./lumen.ts";
import { expect, spyOn, test } from "bun:test";

const INPUT: ControllerInput = {
  body: "lumen",
  eyes: "round",
  world: "space",
  mood: "waiting",
  ambient: "lively",
  sleepAfter: 0,
  drowsyFor: 0,
  speaking: false,
  level: null,
};
const ENV = { lastActivity: 0, look: null };

test("parked tiles reuse their meshes until a trick, ambient movement or entry", () => {
  const motion = new LumenMotion(0, seededRandom(1));
  const parked = motion.sample(0, "off", true, true);
  const meshes = new Set(parked);
  for (let t = 33; t <= 330; t += 33) {
    for (const tile of motion.sample(t, "off", true, true)) meshes.add(tile);
  }
  expect(meshes.size).toBe(3);
  motion.play(330);
  expect(motion.sample(2000, "off", true, true)).not.toEqual(parked);
  const after = motion.sample(11000, "off", true, true);
  expect(motion.sample(11100, "off", true, true)).toBe(after);
  motion.sample(11200, "subtle", true, true);
  expect(motion.sample(12400, "subtle", true, true)).not.toEqual(after);
  motion.enter();
  expect(motion.sample(13000, "off", true, true)).not.toEqual(parked);
});

test("a deployed tile resolves each rotation once for its plane, face and travel", () => {
  const motion = new LumenMotion(0, seededRandom(1));
  const first = motion.sample(0, "lively", false, true);
  const cos = spyOn(Math, "cos");
  try {
    const next = motion.sample(16, "lively", true, true);
    expect(next).toHaveLength(3);
    expect(next[0]!.vertices).not.toEqual(first[0]!.vertices);
    // Three tiles, one travel step plus the draw, five angles per tile.
    expect(cos.mock.calls.length).toBeLessThanOrEqual(3 * 2 * 5);
  } finally {
    cos.mockRestore();
  }
});

test("three beveled meshes start inside the core and deploy in staggered order", () => {
  const motion = new LumenMotion(0, seededRandom(1));
  expect(motion.sample(0, "lively", true, false)).toEqual([]);
  const first = motion.sample(0, "lively", true, true);
  expect(first).toHaveLength(3);
  for (const piece of first) {
    expect(piece.depth).toBeLessThanOrEqual(0);
    expect(
      piece.vertices.every(
        (p) => Math.hypot(p.x, p.y) < bodyGeometry("lumen").radii[0]! * BODY_RADIUS,
      ),
    ).toBe(true);
  }
  const emerging = motion.sample(800, "lively", true, true);
  const centers = emerging
    .toSorted((a, b) => a.id - b.id)
    .map((piece) =>
      Math.hypot(
        piece.vertices.reduce((n, p) => n + p.x, 0) / piece.vertices.length,
        piece.vertices.reduce((n, p) => n + p.y, 0) / piece.vertices.length,
      ),
    );
  expect(centers[0]!).toBeGreaterThan(centers[1]!);
  expect(centers[1]!).toBeGreaterThan(centers[2]!);
  expect(
    motion
      .sample(2200, "lively", true, true)
      .some((piece) => piece.vertices.some((p) => Math.hypot(p.x, p.y) > 24)),
  ).toBe(true);
});

test("each piece crosses front and back with changing volume and finite bounded perspective", () => {
  const motion = new LumenMotion(1, seededRandom(2));
  const depths = [new Set<boolean>(), new Set<boolean>(), new Set<boolean>()];
  const shades = [new Set<number>(), new Set<number>(), new Set<number>()];
  const widths = [new Set<number>(), new Set<number>(), new Set<number>()];
  motion.sample(0, "lively", true, true);
  for (let now = 2400; now < 90000; now += 80) {
    const pieces = motion.sample(now, "lively", true, true);
    expect(pieces.map((p) => p.depth)).toEqual(
      pieces.map((p) => p.depth).toSorted((a, b) => a - b),
    );
    for (const piece of pieces) {
      depths[piece.id]!.add(piece.depth > 0);
      shades[piece.id]!.add(piece.shade);
      widths[piece.id]!.add(
        Math.round(
          Math.max(...piece.vertices.map((p) => p.x)) - Math.min(...piece.vertices.map((p) => p.x)),
        ),
      );
      expect(
        /NaN|Infinity|undefined/.test(piece.body + piece.facet + piece.edge + piece.highlight),
      ).toBe(false);
      expect(piece.body).not.toBe(piece.facet);
      for (const point of piece.vertices) {
        expect(Number.isFinite(point.x) && Number.isFinite(point.y)).toBe(true);
        expect(Math.max(Math.abs(point.x), Math.abs(point.y))).toBeLessThan(40);
      }
    }
    // Different radial shells prevent 3D collisions even when projections overlap.
    const radii = pieces
      .map(({ center }) => Math.hypot(center.x, center.y, center.z))
      .toSorted((a, b) => a - b);
    for (let i = 0; i < 2; i++) {
      const outerReach = Math.hypot(radii[i]! + 1.5, 7.6);
      expect(radii[i + 1]! - 1.5 - outerReach).toBeGreaterThan(0.5);
    }
  }
  for (let i = 0; i < 3; i++) {
    expect(depths[i]!.size).toBe(2);
    expect(Math.max(...shades[i]!) - Math.min(...shades[i]!)).toBeGreaterThan(0.05);
    expect(widths[i]!.size).toBeGreaterThan(3);
  }
});

test("fresh still is deployed and animation does not replay its introduction", () => {
  const avatar = new AvatarController(4, INPUT, 0);
  const still = avatar.still(0, ENV);
  expect(still.fragments.some((p) => p.vertices.some((v) => Math.hypot(v.x, v.y) > 24))).toBe(true);
  expect(avatar.frame(10000, ENV)).toBe(still);
  expect(
    avatar
      .frame(10016, ENV)
      .fragments.some((p) => p.vertices.some((v) => Math.hypot(v.x, v.y) > 24)),
  ).toBe(true);
});

test("pausing during introduction freezes the whole frame and resumes without completing deployment", () => {
  const avatar = new AvatarController(4, INPUT, 0, seededRandom(4));
  const control = new AvatarController(4, INPUT, 0, seededRandom(4));
  for (let now = 0; now <= 640; now += 16) {
    avatar.frame(now, ENV);
    control.frame(now, ENV);
  }
  const frozen = avatar.still(656, ENV);
  avatar.play("orbit", 10000);
  expect(avatar.still(10000, ENV)).toBe(frozen);
  expect(avatar.frame(20000, ENV)).toBe(frozen);
  const resumed = avatar.frame(20016, ENV);
  expect(resumed).toEqual(control.frame(656, ENV));
  for (const piece of resumed.fragments) {
    const previous = frozen.fragments.find((p) => p.id === piece.id)!;
    for (let i = 0; i < piece.vertices.length; i++) {
      expect(
        Math.hypot(
          piece.vertices[i]!.x - previous.vertices[i]!.x,
          piece.vertices[i]!.y - previous.vertices[i]!.y,
        ),
      ).toBeLessThan(1);
    }
    expect(Math.hypot(piece.center.x, piece.center.y, piece.center.z)).toBeLessThan(22);
  }
});

test("morph entry waits for the core; switching away clears both fragment layers", () => {
  const avatar = new AvatarController(4, { ...INPUT, body: "circle" }, 0);
  avatar.frame(0, ENV);
  avatar.update(INPUT, 16);
  expect(avatar.frame(16, ENV).fragments).toEqual([]);
  for (let now = 32; now < 2200; now += 16) avatar.frame(now, ENV);
  expect(avatar.frame(2200, ENV).fragments).toHaveLength(3);
  avatar.update({ ...INPUT, body: "prism" }, 2216);
  expect(avatar.frame(2216, ENV).fragments).toEqual([]);
  avatar.still(2232, ENV);
  avatar.update(INPUT, 10000);
  const still = avatar.still(10000, ENV);
  expect(still.fragments.some((p) => p.vertices.some((v) => Math.hypot(v.x, v.y) > 24))).toBe(true);
});

test("off stays deployed and requested tricks change only Lumen fragments", () => {
  const motion = new LumenMotion(2, seededRandom(3));
  const still = motion.sample(0, "off", true, true);
  expect(motion.sample(20000, "off", true, true)).toEqual(still);
  const a = new AvatarController(4, INPUT, 0, seededRandom(4));
  const b = new AvatarController(4, INPUT, 0, seededRandom(4));
  for (let now = 0; now <= 3000; now += 16) {
    a.frame(now, ENV);
    b.frame(now, ENV);
  }
  a.play("orbit", 3008);
  for (let now = 3008; now < 4000; now += 16) {
    a.frame(now, ENV);
    b.frame(now, ENV);
  }
  const active = a.frame(4000, ENV);
  const baseline = b.frame(4000, ENV);
  expect(active.fragments).not.toEqual(baseline.fragments);
  expect(active.matrix).toEqual(baseline.matrix);
  expect(active.eyes).toEqual(baseline.eyes);
});

const AMBIENTS = ["off", "subtle", "lively"] as const;

/** Every frame of the run has the body's fragment count, inside the view once transformed. */
function fragmentViolations(
  body: (typeof BODIES)[number],
  world: (typeof WORLDS)[number],
  ambient: (typeof AMBIENTS)[number],
  run: EyeStyleRun,
) {
  const violations = new Violations();
  const avatar = new AvatarController(
    17,
    { ...INPUT, body, eyes: run.styles[0]!, world, ambient },
    0,
    run.lumenRandom,
  );
  for (let now = 0; now < (body === "lumen" ? 120000 : 320); now += 160) {
    if (body === "lumen" && now > 0 && now % 16000 === 0) avatar.play("orbit", now);
    const frame = avatar.frame(now, ENV);
    const at = `${world}/${ambient}/${run.styles.join(",")}${run.label} at ${now}ms`;
    const count = frame.fragments.length;
    violations.check(count === (body === "lumen" ? 3 : 0), () => `${at}: ${count} fragments`);
    const [a, b, c, d, e, f] = frame.matrix;
    let extent = 0;
    for (const piece of frame.fragments)
      for (const point of piece.vertices) {
        extent = Math.max(
          extent,
          Math.abs(a * point.x + c * point.y + e),
          Math.abs(b * point.x + d * point.y + f),
        );
      }
    violations.check(extent < 50, () => `${at}: fragment extent ${extent}`);
  }
  return violations.list;
}

// Fragments and the body transform do not depend on the eye style (test-support.test.ts), so
// one run covers every eye style of a body without fragments.
test.each(BODIES.filter((body) => body !== "lumen"))(
  "%s includes bounded full fragment geometry across all eyes, worlds and ambient settings",
  (body) => {
    const violations = WORLDS.flatMap((world) =>
      AMBIENTS.flatMap((ambient) =>
        eyeStyleRuns(body, `fragments:${world}:${ambient}`).flatMap((run) =>
          fragmentViolations(body, world, ambient, run),
        ),
      ),
    );
    expect(violations).toEqual([]);
  },
);

// Lumen motion is random, so each eye style follows its own seeded path, in its own test.
for (const world of WORLDS)
  for (const ambient of AMBIENTS)
    for (const run of eyeStyleRuns("lumen", `fragments:${world}:${ambient}`))
      test(`lumen includes bounded full fragment geometry in ${world}/${ambient} with ${run.styles[0]} eyes${run.label}`, () => {
        expect(fragmentViolations("lumen", world, ambient, run)).toEqual([]);
      });
