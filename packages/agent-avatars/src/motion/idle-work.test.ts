import { AvatarController } from "./controller.ts";
import type { Frame } from "./frame/frame.ts";
import { Spring } from "./spring.ts";
import { ENV, INPUT, eyeBounds, frameMatrix } from "./test-support.ts";
import { expect, spyOn, test } from "bun:test";

function landmarks(frame: Frame) {
  const [a, b, c, d, tx, ty] = frameMatrix(frame);
  const project = (x: number, y: number) => ({ x: a * x + c * y + tx, y: b * x + d * y + ty });
  return [
    project(-33, -33),
    project(33, -33),
    project(-33, 33),
    project(33, 33),
    ...frame.eyes.map((eye) => {
      const { cx, cy } = eyeBounds(eye);
      return project(cx, cy);
    }),
  ];
}

test("small waiting faces share slow paints while tracking gaze, breathing and blinks", () => {
  const paints = new Set<number>();
  let maxError = 0;
  let writes = 0;
  let blinks = 0;
  for (let seed = 1; seed <= 4; seed++) {
    const input = { ...INPUT, mood: "waiting", ambient: "subtle" } as const;
    const reference = new AvatarController(seed, input, 0);
    const small = new AvatarController(seed, input, 0);
    reference.still(0, ENV);
    let previous = small.still(0, ENV);
    for (let i = 1; i <= 300; i++) {
      const time = (i * 1000) / 30;
      const expected = reference.frame(time, ENV);
      const actual = small.frame(time, ENV, 34);
      if (
        actual.transform !== previous.transform ||
        actual.eyes.some((eye, j) => eye.d !== previous.eyes[j]!.d)
      ) {
        writes++;
        paints.add(i);
      }
      previous = actual;
      if (eyeBounds(expected.eyes[0]).height < 3) {
        blinks++;
        expect(actual.eyes).toEqual(expected.eyes);
      }
      const targets = landmarks(expected);
      for (const [index, point] of landmarks(actual).entries()) {
        const target = targets[index]!;
        maxError = Math.max(maxError, Math.hypot(point.x - target.x, point.y - target.y));
      }
    }
  }
  expect(blinks).toBeGreaterThan(0);
  expect((maxError * 34) / 100).toBeLessThan(0.12);
  expect(writes).toBeLessThanOrEqual(720);
  expect(paints.size).toBeLessThanOrEqual(225);
});

test("waiting avatars breathe and look around with at most eight spring steps per frame on average", () => {
  const avatar = new AvatarController(7, { ...INPUT, mood: "waiting", ambient: "subtle" }, 0);
  const initial = avatar.still(0, ENV);
  const step = spyOn(Spring.prototype, "step");
  try {
    let frame = initial;
    for (let i = 1; i <= 90; i++) frame = avatar.frame((i * 1000) / 30, ENV);
    expect(frame.transform).not.toEqual(initial.transform);
    expect(frame.eyes[0].d).not.toEqual(initial.eyes[0].d);
    expect(step.mock.calls.length).toBeLessThanOrEqual(90 * 8);
  } finally {
    step.mockRestore();
  }
});
