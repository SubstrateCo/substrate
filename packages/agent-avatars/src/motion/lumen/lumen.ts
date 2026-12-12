import type { AmbientLevel } from "../../config/presets.ts";
import { fmt, fmtText } from "../../geometry/path.ts";
import { separatedTravel } from "./spacing.ts";

interface Point {
  x: number;
  y: number;
  z: number;
}
interface Orbit {
  radius: number;
  phase: number;
  rate: number;
  roll: number;
  baseInclination: number;
  inclinationFrom: number;
  inclinationTo: number;
  nodeFrom: number;
  nodeTo: number;
  start: number;
  end: number;
}
export interface LumenFragment {
  id: number;
  depth: number;
  body: string;
  facet: string;
  edge: string;
  highlight: string;
  shade: number;
  shine: number;
  vertices: readonly { x: number; y: number }[];
  center: Point;
  normal: Point;
  face3d: readonly Point[];
  plane: Point;
}

const TAU = Math.PI * 2;
const clamp = (n: number) => Math.max(0, Math.min(1, n));
const ease = (n: number) => {
  const p = clamp(n);
  return p * p * p * (10 - 15 * p + 6 * p * p);
};
const OUTLINE = Array.from({ length: 6 }, (_, i) => ({
  x: Math.cos((i * TAU) / 6),
  y: Math.sin((i * TAU) / 6),
}));
const DEPLOY_END = 2080;
const SPEED_BLEND = 1200;
const TRICK_DURATION = 9000;
const TRICK_STAGGER = 300;
const TRICK_WINDOW = TRICK_DURATION + 2 * TRICK_STAGGER;
const speed = (mode: AmbientLevel) => {
  if (mode === "lively") return 0.24;
  if (mode === "subtle") return 0.12;
  return 0;
};
const cross = (a: Point, b: Point): Point => ({
  x: a.y * b.z - a.z * b.y,
  y: a.z * b.x - a.x * b.z,
  z: a.x * b.y - a.y * b.x,
});

function turnZ(x: number, y: number, z: number, cos: number, sin: number): Point {
  return { x: x * cos - y * sin, y: x * sin + y * cos, z };
}

function rounded(points: readonly { x: number; y: number }[]): string {
  // Runs for every fragment of every frame: build the string directly, without per-point objects.
  const count = points.length;
  const last = points[count - 1]!;
  let path = `M${fmtText(points[0]!.x * 0.84 + last.x * 0.16)} ${fmtText(points[0]!.y * 0.84 + last.y * 0.16)}`;
  for (let i = 0; i < count; i++) {
    const p = points[i]!;
    const before = points[(i - 1 + count) % count]!;
    const after = points[(i + 1) % count]!;
    path +=
      `L${fmtText(p.x * 0.84 + before.x * 0.16)} ${fmtText(p.y * 0.84 + before.y * 0.16)}` +
      `Q${fmtText(p.x)} ${fmtText(p.y)} ` +
      `${fmtText(p.x * 0.84 + after.x * 0.16)} ${fmtText(p.y * 0.84 + after.y * 0.16)}`;
  }
  return path + "Z";
}

function silhouette(points: readonly { x: number; y: number }[]) {
  const sorted = points.toSorted((a, b) => a.x - b.x || a.y - b.y);
  const half = (vertices: typeof sorted) => {
    const out: typeof sorted = [];
    for (const p of vertices) {
      while (out.length > 1) {
        const a = out[out.length - 2]!;
        const b = out[out.length - 1]!;
        if ((b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x) > 0) break;
        out.pop();
      }
      out.push(p);
    }
    return out.slice(0, -1);
  };
  return [...half(sorted), ...half(sorted.toReversed())];
}

export class LumenMotion {
  private start: number | null = null;
  private deployed = false;
  private trick: number | null = null;
  private mode: AmbientLevel | null = null;
  private last = 0;
  private angle = 0;
  private speedFrom = 0;
  private speedTo = 0;
  private speedStart = 0;
  private nextAuto = Infinity;
  private readonly orbits: Orbit[];
  private travel = [0, 0, 0];
  private parked: LumenFragment[] | null = null;
  constructor(
    private readonly phase: number,
    private readonly random: () => number = Math.random,
  ) {
    const offset = random() * TAU;
    this.orbits = [0, 1, 2].map((id) => {
      const node = random() * TAU;
      return {
        radius: 22 + id * 6,
        phase: offset + (id * TAU) / 3 + random() * 0.4,
        rate: 0.8 + id * 0.2 + random() * 0.03,
        roll: 0.4 + id * 0.15 + random() * 0.04,
        baseInclination: 0.48 + id * 0.28,
        inclinationFrom: 0.48 + id * 0.28 + random() * 0.12,
        inclinationTo: 0.48 + id * 0.28 + random() * 0.12,
        nodeFrom: node,
        nodeTo: node + (random() - 0.5) * 1.8,
        start: 0,
        end: 1 + random() * 0.8,
      };
    });
  }

  enter(): void {
    this.parked = null;
    this.start = null;
    this.deployed = false;
    this.trick = null;
    this.mode = null;
    this.angle = 0;
    this.travel = [0, 0, 0];
    this.nextAuto = Infinity;
    for (const orbit of this.orbits) {
      orbit.start = 0;
      orbit.end = 1 + this.random() * 0.8;
      orbit.inclinationFrom = orbit.inclinationTo;
      orbit.nodeFrom = orbit.nodeTo;
      orbit.inclinationTo = orbit.baseInclination + this.random() * 0.12;
      orbit.nodeTo += (this.random() - 0.5) * 1.8;
    }
  }
  play(now: number): void {
    if (this.trick !== null && now < this.trick + TRICK_WINDOW) return;
    this.trick = now;
  }

  private currentSpeed(now: number): number {
    return (
      this.speedFrom + (this.speedTo - this.speedFrom) * ease((now - this.speedStart) / SPEED_BLEND)
    );
  }

  private integral(now: number): number {
    // Integrate eased speed so a mode change never replaces the accumulated phase.
    const elapsed = Math.max(0, now - this.speedStart) / 1000;
    const duration = SPEED_BLEND / 1000;
    const p = clamp(elapsed / duration);
    const area = duration * (p ** 6 - 3 * p ** 5 + 2.5 * p ** 4) + Math.max(0, elapsed - duration);
    return this.speedFrom * elapsed + (this.speedTo - this.speedFrom) * area;
  }

  private orbitalPlane(orbit: Orbit, clock: number) {
    // Choose a new random destination only at a waypoint, never once per frame.
    while (clock >= orbit.end) {
      orbit.inclinationFrom = orbit.inclinationTo;
      orbit.nodeFrom = orbit.nodeTo;
      orbit.start = orbit.end;
      orbit.end += 1 + this.random() * 0.8;
      orbit.inclinationTo = orbit.baseInclination + this.random() * 0.12;
      orbit.nodeTo += (this.random() - 0.5) * 1.8;
    }
    const blend = ease((clock - orbit.start) / (orbit.end - orbit.start));
    return {
      inclination: orbit.inclinationFrom + (orbit.inclinationTo - orbit.inclinationFrom) * blend,
      node: orbit.nodeFrom + (orbit.nodeTo - orbit.nodeFrom) * blend,
    };
  }

  private formationAngle(now: number, id: number): number {
    return this.trick === null
      ? 0
      : TAU * ease((now - this.trick - id * TRICK_STAGGER) / TRICK_DURATION);
  }

  private geometry(id: number, now: number, orbitalAngle: number, tilt: number) {
    const orbit = this.orbits[id]!;
    const trickAngle = this.formationAngle(now, id);
    const fan = Math.sin(trickAngle / 2) ** 2;
    const age = (now - this.start!) / 1000;
    const deploy = this.deployed ? 1 : ease((age - id * 0.24) / 1.6);
    const orientation = this.orbitalPlane(orbit, orbitalAngle);
    const ax = (orientation.inclination + fan * 0.04) * tilt;
    const az = orientation.node;
    // Parameterize the actual 3D ellipse by its apparent azimuth. Spacing can
    // then coordinate progress without moving a tile off its independent plane.
    const azimuth = orbit.phase + this.travel[id]! - az;
    const cosX = Math.cos(ax);
    const sinX = Math.sin(ax);
    const cosZ = Math.cos(az);
    const sinZ = Math.sin(az);
    const angle = Math.atan2(Math.sin(azimuth) / cosX, Math.cos(azimuth));
    // Rotate the radius and the plane normal about X, then Z, in the same basis.
    // Keep the signed zeros of the original rotation during deployment.
    const radialY = Math.sin(angle);
    const radial = turnZ(Math.cos(angle), radialY * cosX, radialY * sinX + 0, cosZ, sinZ);
    const radius = (orbit.radius + fan * 1.1) * deploy;
    const center = { x: radial.x * radius, y: radial.y * radius, z: radial.z * radius };
    const normal = { x: -radial.x, y: -radial.y, z: -radial.z };
    const plane = turnZ(0, 0 - sinX, cosX, cosZ, sinZ);
    const tangent = cross(plane, normal);
    const spin = orbit.phase * 0.3 + orbitalAngle * orbit.roll + trickAngle;
    const cosSpin = Math.cos(spin);
    const sinSpin = Math.sin(spin);
    const u = {
      x: tangent.x * cosSpin + plane.x * sinSpin,
      y: tangent.y * cosSpin + plane.y * sinSpin,
      z: tangent.z * cosSpin + plane.z * sinSpin,
    };
    const v = cross(normal, u);
    const ring = (size: number, depth: number) =>
      OUTLINE.map(({ x, y }) => ({
        x: center.x + u.x * x * size + v.x * y * size + normal.x * depth,
        y: center.y + u.y * x * size + v.y * y * size + normal.y * depth,
        z: center.z + u.z * x * size + v.z * y * size + normal.z * depth,
      }));
    const project = (p: Point) => {
      const perspective = 180 / (180 - p.z);
      return { x: fmt(p.x * perspective), y: fmt(p.y * perspective) };
    };
    const face3d = ring(7.6, 1.5);
    const outer = ring(7.6, -1.5).map(project);
    const inner = face3d.map(project);
    const rim = ring(8.2, 0).map(project);
    return {
      center,
      normal,
      plane,
      face3d,
      outer,
      inner,
      rim,
      projectedCenter: project(center),
      vertices: [...outer, ...inner, ...rim],
    };
  }

  private advanceTravel(now: number, releaseAt: number) {
    const from = Math.max(this.last, releaseAt);
    if (now <= from) return;
    const previousAngle = this.angle;
    const baseAt = (time: number) => previousAngle + this.integral(time) - this.integral(from);
    const tiltAt = (time: number) => (this.deployed ? 1 : ease((time - releaseAt) / 1800));
    if (this.integral(now) === this.integral(from) && this.trick === null) return;
    this.parked = null;
    for (let time = from; time < now;) {
      const end = Math.min(now, time + 16);
      const dt = (end - time) / 1000;
      const clock = baseAt(time) * tiltAt(time);
      const nextClock = baseAt(end) * tiltAt(end);
      const desired = this.orbits.map((orbit, id) =>
        Math.max(
          0,
          (nextClock - clock) * orbit.rate +
            this.formationAngle(end, id) -
            this.formationAngle(time, id),
        ),
      );
      const tiles = this.orbits.map((_, id) => {
        const geometry = this.geometry(id, time, clock, tiltAt(time));
        return { center: geometry.projectedCenter, vertices: geometry.vertices };
      });
      const angles = this.orbits.map((orbit, id) => orbit.phase + this.travel[id]!);
      const delta = separatedTravel(tiles, angles, desired, dt);
      for (let id = 0; id < 3; id++) this.travel[id]! += delta[id]!;
      time = end;
    }
  }

  sample(now: number, ambient: AmbientLevel, live: boolean, ready: boolean): LumenFragment[] {
    if (!ready) return [];
    if (this.start === null) {
      this.start = now;
      this.deployed = !live || ambient === "off";
      this.mode = ambient;
      this.last = now;
      this.speedStart = now;
      this.speedFrom = this.speedTo = speed(ambient);
      if (ambient === "lively") this.nextAuto = now + 14000 + this.phase * 1000;
    }
    // First park every hull clear of the core in the screen plane, then unlock depth.
    const releaseAt = this.start + (this.deployed ? 0 : DEPLOY_END);
    const introEnd = this.deployed ? this.start : releaseAt + 1800;
    if (this.trick !== null) this.trick = Math.max(this.trick, introEnd);
    this.advanceTravel(now, releaseAt);
    const from = Math.max(this.last, releaseAt);
    if (now > from) this.angle += this.integral(now) - this.integral(from);
    this.last = now;
    if (ambient !== this.mode) {
      this.speedFrom = this.currentSpeed(now);
      this.speedTo = speed(ambient);
      this.speedStart = now;
      this.mode = ambient;
      this.nextAuto = ambient === "lively" ? now + 14000 + this.phase * 1000 : Infinity;
    }
    if (now >= this.nextAuto) {
      this.play(now);
      this.nextAuto = now + 24000;
    }
    if (this.trick !== null) {
      this.trick = Math.max(this.trick, introEnd);
      if (now >= this.trick + TRICK_WINDOW) this.trick = null;
    }
    const tilt = this.deployed ? 1 : ease((now - releaseAt) / 1800);
    const orbitalAngle = this.angle * tilt;
    // Travel invalidates the mesh even while easing down to ambient off.
    const parked = ambient === "off" && now >= introEnd && this.trick === null;
    if (parked && this.parked) return this.parked;
    const fragments = [0, 1, 2]
      .map((id) => {
        const { center, normal, plane, face3d, outer, inner, rim, vertices } = this.geometry(
          id,
          now,
          orbitalAngle,
          tilt,
        );
        const face = normal.z >= 0 ? inner : outer;
        const edge = [rim[0]!, rim[1]!, face[1]!, face[0]!];
        const facing = normal.z / Math.sqrt(normal.z * normal.z + 0.04);
        const shine = clamp(
          (normal.x * -0.35 + normal.y * -0.5) * facing + Math.abs(normal.z) * 0.75,
        );
        return {
          id,
          depth: center.z,
          body: rounded(silhouette(vertices)),
          facet: rounded(face),
          edge: rounded(edge),
          highlight: `M${face
            .slice(0, 3)
            .map((p) => `${p.x} ${p.y}`)
            .join("L")}`,
          shade: fmt(0.06 + (1 - shine) * 0.2),
          shine: fmt(shine * 0.4),
          vertices,
          center,
          normal,
          face3d,
          plane,
        };
      })
      .sort((a, b) => a.depth - b.depth);
    this.parked = parked ? fragments : null;
    return fragments;
  }
}
