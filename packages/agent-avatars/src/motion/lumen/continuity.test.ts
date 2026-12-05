import { seededRandom } from "../../config/generate.ts";
import type { AmbientLevel } from "../../config/presets.ts";
import { bodyGeometry } from "../../geometry/bodies.ts";
import { AvatarController, type ControllerInput } from "../controller.ts";
import { BODY_RADIUS } from "../frame/frame.ts";
import { LumenMotion, type LumenFragment } from "./lumen.ts";
import { expect, test } from "bun:test";

const ordered = (pieces: readonly LumenFragment[]) => pieces.toSorted((a, b) => a.id - b.id);
const createMotion = (seed: number) => new LumenMotion(seed, seededRandom(seed + 1));
const displacement = (a: readonly LumenFragment[], b: readonly LumenFragment[]) =>
  Math.max(
    ...ordered(a).flatMap((piece, i) =>
      piece.vertices.map((p, j) => {
        const q = ordered(b)[i]!.vertices[j]!;
        return Math.hypot(p.x - q.x, p.y - q.y);
      }),
    ),
  );

test("world-space orbits are not one rigid ring and their relative phases change", () => {
  const motion = createMotion(1);
  motion.sample(0, "lively", true, true);
  const dots: number[][] = [[], [], []];
  let noncoplanar = 0;
  let samples = 0;
  for (let now = 4000; now <= 64000; now += 160) {
    const pieces = ordered(motion.sample(now, "lively", true, true));
    const units = pieces.map(({ center }) => {
      const radius = Math.hypot(center.x, center.y, center.z);
      return { x: center.x / radius, y: center.y / radius, z: center.z / radius };
    });
    const [a, b, c] = units;
    const determinant =
      a!.x * (b!.y * c!.z - b!.z * c!.y) -
      a!.y * (b!.x * c!.z - b!.z * c!.x) +
      a!.z * (b!.x * c!.y - b!.y * c!.x);
    if (Math.abs(determinant) > 0.05) noncoplanar++;
    samples++;
    for (let i = 0; i < 3; i++) {
      const p = units[i]!;
      const q = units[(i + 1) % 3]!;
      dots[i]!.push(p.x * q.x + p.y * q.y + p.z * q.z);
    }
  }
  expect(noncoplanar / samples).toBeGreaterThan(0.5);
  for (const pair of dots) expect(Math.max(...pair) - Math.min(...pair)).toBeGreaterThan(0.2);
});

test("each sampled orbital plane wanders independently and remains a distinct axis", () => {
  const motion = createMotion(1);
  motion.sample(0, "lively", true, true);
  const first = ordered(motion.sample(4000, "lively", true, true));
  const excursions = [0, 0, 0];
  for (let now = 4160; now <= 120000; now += 160) {
    const pieces = ordered(motion.sample(now, "lively", true, true));
    for (let id = 0; id < 3; id++) {
      const a = pieces[id]!;
      const b = pieces[(id + 1) % 3]!;
      const dot = a.plane.x * b.plane.x + a.plane.y * b.plane.y + a.plane.z * b.plane.z;
      expect(Math.abs(dot)).toBeLessThan(0.995);
      expect(
        Math.abs(a.plane.x * a.normal.x + a.plane.y * a.normal.y + a.plane.z * a.normal.z),
      ).toBeLessThan(1e-9);
      const initial = first[id]!.plane;
      excursions[id] = Math.max(
        excursions[id]!,
        Math.hypot(a.plane.x - initial.x, a.plane.y - initial.y, a.plane.z - initial.z),
      );
    }
  }
  for (const excursion of excursions) expect(excursion).toBeGreaterThan(0.2);
});

test("new random plane destinations are chosen during animation at waypoints, not on each frame or policy change", () => {
  let decisions = 0;
  const values = seededRandom(2);
  const motion = new LumenMotion(1, () => {
    decisions++;
    return values();
  });
  const first = motion.sample(0, "lively", true, true);
  const initialDecisions = decisions;
  expect(motion.sample(0, "subtle", true, true)).toEqual(first);
  expect(decisions).toBe(initialDecisions);
  for (let now = 16; now <= 30000; now += 16) motion.sample(now, "lively", true, true);
  expect(decisions).toBeGreaterThan(initialDecisions);
  expect(decisions - initialDecisions).toBeLessThan(100);
});

test("the avatar phase does not lock orbital planes to the same tracks", () => {
  const a = new LumenMotion(1, seededRandom(2));
  const b = new LumenMotion(1, seededRandom(3));
  a.sample(0, "lively", true, true);
  b.sample(0, "lively", true, true);
  const first = ordered(a.sample(8000, "lively", true, true));
  const second = ordered(b.sample(8000, "lively", true, true));
  for (let id = 0; id < 3; id++) expect(first[id]!.plane).not.toEqual(second[id]!.plane);
});

for (const from of ["lively", "subtle", "off"] as const) {
  for (const to of ["lively", "subtle", "off"] as const) {
    if (from === to) continue;
    for (const at of [400, 1000, 8000, 17000]) {
      test(`${from} to ${to} at ${at}ms preserves phase, entry and active formation`, () => {
        const motion = createMotion(1);
        for (let now = 0; now < at; now += 16) motion.sample(now, from, true, true);
        if (at === 17000) motion.play(at - 1000);
        const before = motion.sample(at, from, true, true);
        const after = motion.sample(at, to, true, true);
        expect(after).toEqual(before);
        let previous = after;
        for (let now = at + 16; now <= at + 2400; now += 16) {
          const next = motion.sample(now, to, true, true);
          expect(displacement(previous, next)).toBeLessThan(1.5);
          previous = next;
        }
      });
    }
  }
}

test("repeated requested formations coalesce instead of resetting the active curve", () => {
  const motion = createMotion(1);
  for (let now = 0; now <= 4000; now += 16) motion.sample(now, "lively", true, true);
  motion.play(4000);
  const before = motion.sample(5000, "lively", true, true);
  motion.play(5000);
  expect(motion.sample(5000, "lively", true, true)).toEqual(before);
  motion.play(5000);
  expect(motion.sample(5000, "lively", true, true)).toEqual(before);
});

function hull(points: LumenFragment["vertices"]) {
  const sorted = points.toSorted((a, b) => a.x - b.x || a.y - b.y);
  const half = (vertices: typeof sorted) => {
    const out: typeof sorted = [];
    for (const p of vertices) {
      while (out.length > 1) {
        const a = out.at(-2)!;
        const b = out.at(-1)!;
        if ((b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x) > 0) break;
        out.pop();
      }
      out.push(p);
    }
    return out.slice(0, -1);
  };
  return [...half(sorted), ...half(sorted.toReversed())];
}

function overlap(piece: LumenFragment) {
  const polygon = hull(piece.vertices);
  const core = bodyGeometry("lumen").radii[0]! * BODY_RADIUS;
  let inside = 0;
  let covered = 0;
  for (
    let x = Math.min(...polygon.map((p) => p.x));
    x <= Math.max(...polygon.map((p) => p.x));
    x += 0.25
  ) {
    for (
      let y = Math.min(...polygon.map((p) => p.y));
      y <= Math.max(...polygon.map((p) => p.y));
      y += 0.25
    ) {
      if (
        !polygon.every((a, i) => {
          const b = polygon[(i + 1) % polygon.length]!;
          return (b.x - a.x) * (y - a.y) - (b.y - a.y) * (x - a.x) >= 0;
        })
      )
        continue;
      inside++;
      if (Math.hypot(x, y) < core) covered++;
    }
  }
  return inside === 0 ? 0 : covered / inside;
}

test.each([0, 1, 2, 4, 6])(
  "entry and normal layer crossings happen only when the projected hull clears the core, seed %p",
  (seed) => {
    const motion = createMotion(seed);
    let previous = ordered(motion.sample(0, "lively", true, true));
    let releases = 0;
    for (let now = 10; now <= 40000; now += 10) {
      const next = ordered(motion.sample(now, "lively", true, true));
      for (let id = 0; id < 3; id++) {
        if (previous[id]!.depth > 0 !== next[id]!.depth > 0) {
          expect(overlap(next[id]!)).toBeLessThan(0.01);
          expect(overlap(previous[id]!)).toBeLessThan(0.01);
          releases++;
        }
      }
      previous = next;
    }
    expect(releases).toBeGreaterThan(3);
  },
);

test("downgrading during an autonomous formation finishes continuously, without a catch-up on re-enable", () => {
  for (const to of ["subtle", "off"] as const satisfies readonly AmbientLevel[]) {
    const a = createMotion(1);
    for (let now = 0; now <= 17000; now += 16) {
      a.sample(now, "lively", true, true);
    }
    const before = a.sample(17000, "lively", true, true);
    expect(a.sample(17000, to, true, true)).toEqual(before);
    for (let now = 17016; now < 24000; now += 16) a.sample(now, to, true, true);
    const stopped = a.sample(24000, to, true, true);
    expect(a.sample(24000, "lively", true, true)).toEqual(stopped);
    expect(displacement(stopped, a.sample(24016, "lively", true, true))).toBeLessThan(0.3);
  }
});

test("all three actual hex face planes point at the core through entry, orbit, own roll and formations", () => {
  for (const initiallyStill of [false, true]) {
    const motion = createMotion(1);
    motion.sample(0, "lively", !initiallyStill, true);
    for (let now = 0; now <= 50000; now += 32) {
      if (now === 4000 || now === 16000) motion.play(now);
      let ambient: AmbientLevel = "lively";
      if (now >= 8000 && now < 16000) ambient = "subtle";
      if (now >= 16000 && now < 24000) ambient = "off";
      for (const piece of motion.sample(now, ambient, true, true)) {
        expect(piece.face3d).toHaveLength(6);
        const [a, b, c] = piece.face3d;
        const ab = { x: b!.x - a!.x, y: b!.y - a!.y, z: b!.z - a!.z };
        const ac = { x: c!.x - a!.x, y: c!.y - a!.y, z: c!.z - a!.z };
        const normal = {
          x: ab.y * ac.z - ab.z * ac.y,
          y: ab.z * ac.x - ab.x * ac.z,
          z: ab.x * ac.y - ab.y * ac.x,
        };
        const length = Math.hypot(normal.x, normal.y, normal.z);
        const radius = Math.hypot(piece.center.x, piece.center.y, piece.center.z);
        const inward =
          radius === 0
            ? piece.normal
            : {
                x: -piece.center.x / radius,
                y: -piece.center.y / radius,
                z: -piece.center.z / radius,
              };
        const dot = (normal.x * inward.x + normal.y * inward.y + normal.z * inward.z) / length;
        expect(dot).toBeGreaterThan(0.999999);
        const side = Math.hypot(ab.x, ab.y, ab.z);
        for (let i = 0; i < 6; i++) {
          const p = piece.face3d[i]!;
          const q = piece.face3d[(i + 1) % 6]!;
          expect(Math.hypot(p.x - q.x, p.y - q.y, p.z - q.z)).toBeCloseTo(side, 8);
        }
      }
    }
  }
});

test("Orbit and Peek coalesce in the controller and ambient changes preserve the whole rendered frame at the same timestamp", () => {
  const input: ControllerInput = {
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
  const env = { lastActivity: 0, look: null };
  const avatar = new AvatarController(1, input, 0);
  for (let now = 0; now <= 8000; now += 16) avatar.frame(now, env);
  avatar.play("orbit", 8000);
  const before = avatar.frame(9000, env);
  avatar.play("peek", 9000);
  expect(avatar.frame(9000, env)).toEqual(before);
  avatar.update({ ...input, ambient: "off" }, 9000);
  expect(avatar.frame(9000, env)).toEqual(before);
  const frozen = avatar.still(9016, env);
  avatar.play("orbit", 20000);
  expect(avatar.still(20000, env)).toBe(frozen);
  expect(avatar.frame(30000, env)).toBe(frozen);
  expect(displacement(frozen.fragments, avatar.frame(30016, env).fragments)).toBeLessThan(1.5);
});
