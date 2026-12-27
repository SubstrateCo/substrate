import * as paths from "../geometry/path.ts";
import { AvatarController, type ControllerInput, type Environment } from "./controller.ts";
import { eyeBounds, frameMatrix } from "./test-support.ts";
import { describe, expect, spyOn, test } from "bun:test";

const INPUT: ControllerInput = {
  mood: "waiting",
  body: "circle",
  eyes: "round",
  world: "floor",
  ambient: "lively",
  sleepAfter: 1000,
  drowsyFor: 500,
  speaking: false,
  level: null,
};

const env = (lastActivity: number): Environment => ({ lastActivity, look: null });

describe("sleep", () => {
  test("gets drowsy after the idle time, then falls asleep", () => {
    const avatar = new AvatarController(1, INPUT, 0);
    avatar.frame(900, env(0));
    expect(avatar.currentMood).toBe("waiting");
    avatar.frame(1100, env(0));
    expect(avatar.currentMood).toBe("drowsy");
    avatar.frame(1600, env(0));
    expect(avatar.currentMood).toBe("asleep");
  });

  test("page activity wakes it", () => {
    const avatar = new AvatarController(1, INPUT, 0);
    avatar.frame(1600, env(0));
    avatar.frame(1700, env(1650));
    expect(avatar.currentMood).toBe("waiting");
  });

  test("only sleeps while waiting", () => {
    const avatar = new AvatarController(1, { ...INPUT, mood: "working" }, 0);
    avatar.frame(5000, env(0));
    expect(avatar.currentMood).toBe("working");
  });

  test("never sleeps when sleepAfter is 0", () => {
    const avatar = new AvatarController(1, { ...INPUT, sleepAfter: 0 }, 0);
    avatar.frame(60_000, env(0));
    expect(avatar.currentMood).toBe("waiting");
  });
});

describe("pokes", () => {
  test("one poke cheers it up for a moment, then it goes back to its mood", () => {
    const avatar = new AvatarController(1, { ...INPUT, sleepAfter: 0 }, 0);
    avatar.poke(0.2, -0.3, 100);
    avatar.frame(700, env(0));
    expect(avatar.currentMood).toBe("happy");
    avatar.frame(2000, env(0));
    expect(avatar.currentMood).toBe("waiting");
  });

  test("rapid pokes make it dizzy", () => {
    const avatar = new AvatarController(1, { ...INPUT, sleepAfter: 0 }, 0);
    for (const time of [100, 300, 500, 700]) avatar.poke(0, 0, time);
    avatar.frame(800, env(0));
    expect(avatar.currentMood).toBe("dizzy");
  });
});

describe("stroking", () => {
  test("a quick back-and-forth over it makes it happy", () => {
    const avatar = new AvatarController(1, { ...INPUT, sleepAfter: 0 }, 0);
    [-0.5, 0.5, -0.5, 0.5, -0.5].forEach((x, i) => avatar.setHover({ x, y: 0 }, i * 100));
    avatar.frame(500, env(0));
    expect(avatar.currentMood).toBe("happy");
  });
});

describe("frames", () => {
  test("keeps breathing without resolving gesture angles between gestures", () => {
    const avatar = new AvatarController(1, { ...INPUT, ambient: "off" }, 0);
    const initial = avatar.frame(0, env(0));
    const angles = spyOn(Math, "atan2");
    try {
      for (let t = 33; t < 330; t += 33) avatar.frame(t, env(0));
      const breathing = avatar.frame(330, env(0));
      expect(breathing.transform).not.toBe(initial.transform);
      expect(angles.mock.calls.length).toBe(0);
      avatar.play("jump", 330);
      expect(avatar.frame(330, env(0)).transform).toBe(breathing.transform);
      expect(frameMatrix(avatar.frame(770, env(0)))[5]).toBeLessThan(
        frameMatrix(breathing)[5] - 15,
      );
    } finally {
      angles.mockRestore();
    }
  });

  test("shares a resting outline but draws moving outlines independently", () => {
    const input = { ...INPUT, body: "flower", ambient: "subtle" } as const;
    const draw = spyOn(paths, "radialPath");
    try {
      const avatars = Array.from({ length: 10 }, (_, i) => new AvatarController(i, input, 0));
      const bodies = avatars.map((avatar) => avatar.frame(0, env(0)).body);
      expect(new Set(bodies).size).toBe(1);
      expect(bodies[0]).toStartWith("M");
      expect(draw.mock.calls.length).toBeLessThanOrEqual(1);
      const moving = avatars[0]!;
      moving.update({ ...input, ambient: "lively" }, 1);
      for (let t = 33; t < 500; t += 33) moving.frame(t, env(0));
      expect(moving.frame(500, env(0)).body).not.toBe(bodies[0]!);
      expect(avatars[1]!.frame(500, env(0)).body).toBe(bodies[0]!);
    } finally {
      draw.mockRestore();
    }
  });

  test("turning the head fully around hides the eyes", () => {
    const avatar = new AvatarController(1, { ...INPUT, sleepAfter: 0 }, 0);
    avatar.play("spin", 0);
    const halfway = avatar.frame(640, env(0));
    const facing = new AvatarController(1, { ...INPUT, sleepAfter: 0 }, 0).still(0, env(0));
    expect(Math.max(...halfway.eyes.map((eye) => eye.opacity))).toBeLessThan(0.2);
    expect(Math.min(...facing.eyes.map((eye) => eye.opacity))).toBe(1);
  });
});

const awake: ControllerInput = { ...INPUT, sleepAfter: 0 };
const eyesVisible = (frame: { eyes: { opacity: number }[] }) =>
  Math.max(...frame.eyes.map((eye) => eye.opacity));
const scaleOf = (frame: { transform: string }) =>
  Number(/scale\(([-\d.]+)/.exec(frame.transform)?.[1]);

describe("listening", () => {
  test("follows the supplied target without hover", () => {
    const input: ControllerInput = { ...awake, mood: "listening", ambient: "off" };
    const left = new AvatarController(1, input, 0).still(0, {
      lastActivity: 0,
      look: { x: -0.7, y: -0.5 },
    });
    const right = new AvatarController(1, input, 0).still(0, {
      lastActivity: 0,
      look: { x: 0.7, y: 0.5 },
    });
    expect(eyeBounds(right.eyes[0]).cx - eyeBounds(left.eyes[0]).cx).toBeGreaterThan(5);
    expect(eyeBounds(right.eyes[0]).cy - eyeBounds(left.eyes[0]).cy).toBeGreaterThan(3);
  });

  test("acknowledges occasionally and holds still between nods", () => {
    const input: ControllerInput = { ...awake, mood: "listening", ambient: "subtle" };
    const avatar = new AvatarController(1, input, 0);
    const quiet = new AvatarController(1, { ...input, ambient: "off" }, 0);
    let acknowledging = 0;
    let largest = 0;
    const frames = 1875;
    for (let i = 0; i < frames; i++) {
      const now = i * 16;
      const difference = Math.abs(
        eyeBounds(avatar.frame(now, env(now)).eyes[0]).cy -
          eyeBounds(quiet.frame(now, env(now)).eyes[0]).cy,
      );
      if (difference > 1.5) acknowledging++;
      largest = Math.max(largest, difference);
    }
    expect(acknowledging / frames).toBeGreaterThan(0.03);
    expect(acknowledging / frames).toBeLessThan(0.25);
    expect(largest).toBeLessThan(8);
  });
});

describe("motion interruptions", () => {
  const input: ControllerInput = { ...awake, mood: "listening", ambient: "off" };
  const scenarios = [
    {
      name: "a requested gesture interrupts a jump",
      start: (avatar: AvatarController) => avatar.play("jump", 0),
      interrupt: (avatar: AvatarController, now: number) => avatar.play("nod", now),
      at: 400,
      after: input,
    },
    {
      name: "another poke interrupts the first recoil",
      start: (avatar: AvatarController) => avatar.poke(0.8, 0.5, 0),
      interrupt: (avatar: AvatarController, now: number) => avatar.poke(-0.8, -0.5, now),
      at: 80,
      after: input,
    },
    {
      name: "a mood transition interrupts an automatic spin",
      start: (avatar: AvatarController) =>
        avatar.update({ ...input, mood: "happy", ambient: "lively" }, 0),
      interrupt: (avatar: AvatarController, now: number) => avatar.update(input, now),
      at: 400,
      after: input,
    },
  ];

  for (const scenario of scenarios) {
    test(scenario.name, () => {
      const avatar = new AvatarController(1, input, 0);
      avatar.frame(0, env(0));
      scenario.start(avatar);
      for (let now = 16; now < scenario.at; now += 16) avatar.frame(now, env(now));
      const beforeFrame = avatar.frame(scenario.at, env(scenario.at));
      const before = frameMatrix(beforeFrame);
      scenario.interrupt(avatar, scenario.at);
      const replacedFrame = avatar.frame(scenario.at, env(scenario.at));
      const replaced = frameMatrix(replacedFrame);
      expect(replacedFrame.eyes).toEqual(beforeFrame.eyes);
      expect(Math.max(...before.map((value, i) => Math.abs(value - replaced[i]!)))).toBeLessThan(
        0.001,
      );
      let previous = replaced;
      for (let now = scenario.at + 16; now <= scenario.at + 1200; now += 16) {
        const next = frameMatrix(avatar.frame(now, env(now)));
        expect(
          Math.max(...next.slice(0, 4).map((value, i) => Math.abs(value - previous[i]!))),
        ).toBeLessThan(0.06);
        // Translation and lighting move less than 2% of the 100-unit view box per frame.
        expect(
          Math.max(...next.slice(4).map((value, i) => Math.abs(value - previous[i + 4]!))),
        ).toBeLessThan(2);
        previous = next;
      }
      for (let now = scenario.at + 1216; now <= 5000; now += 16) avatar.frame(now, env(now));
      const settled = frameMatrix(avatar.frame(5000, env(5000)));
      const resting = new AvatarController(1, scenario.after, 0);
      for (let now = 0; now < 5000; now += 16) resting.frame(now, env(now));
      const reference = frameMatrix(resting.frame(5000, env(5000)));
      expect(Math.max(...settled.map((value, i) => Math.abs(value - reference[i]!)))).toBeLessThan(
        0.1,
      );
    });
  }
});

describe("transitions", () => {
  test("a morph away from a star is unchanged by rendering another star", () => {
    const input: ControllerInput = { ...awake, body: "star", ambient: "off" };
    const morph = (interleaved: boolean) => {
      const avatar = new AvatarController(1, input, 0);
      const other = new AvatarController(2, { ...input, mood: "happy" }, 0);
      const initial = avatar.frame(0, env(0)).body;
      avatar.update({ ...input, body: "circle" }, 0);
      const bodies: string[] = [];
      for (let now = 16; now <= 2000; now += 16) {
        if (interleaved) other.frame(now, env(0));
        bodies.push(avatar.frame(now, env(0)).body);
      }
      return { initial, bodies };
    };
    const isolated = morph(false);
    const interleaved = morph(true);
    const circle = new AvatarController(1, { ...input, body: "circle" }, 0).frame(0, env(0)).body;
    expect(isolated.bodies[0]).toBe(isolated.initial);
    expect(isolated.bodies[30]).not.toBe(isolated.initial);
    expect(isolated.bodies[30]).not.toBe(circle);
    expect(isolated.bodies.at(-1)).toBe(circle);
    expect(interleaved.bodies).toEqual(isolated.bodies);
  });

  test("a body change morphs the outline only while the face is turned away", () => {
    const avatar = new AvatarController(1, awake, 0);
    const before = avatar.frame(16, env(0)).body;
    avatar.update({ ...awake, body: "hexagon" }, 100);
    let morphing = 0;
    let morphedInView = 0;
    for (let now = 116; now < 1400; now += 16) {
      const frame = avatar.frame(now, env(0));
      if (frame.body === before) continue;
      morphing++;
      if (eyesVisible(frame) > 0.2) morphedInView++;
      if (frame.body === avatar.frame(now + 16, env(0)).body) break;
    }
    expect(morphing).toBeGreaterThan(5);
    expect(morphedInView).toBe(0);
  });

  test("a new mood plays a motion into it", () => {
    const avatar = new AvatarController(1, awake, 0);
    avatar.frame(16, env(0));
    avatar.update({ ...awake, mood: "happy" }, 100);
    const lowest = Math.min(
      ...Array.from({ length: 40 }, (_, i) => eyesVisible(avatar.frame(116 + i * 16, env(0)))),
    );
    expect(lowest).toBeLessThan(0.2);
  });
});

describe("space", () => {
  test("floats around in space with a center pivot", () => {
    const floating = new AvatarController(1, { ...awake, world: "space" }, 0);
    const early = floating.frame(1000, env(0));
    const later = floating.frame(3000, env(0));
    expect(later.transform).not.toBe(early.transform);
    expect(later.transform).toContain("translate(0 0) scale(");
    expect(new AvatarController(1, awake, 0).frame(1000, env(0)).transform).not.toContain(
      "translate(0 0) scale(",
    );
  });

  test("a swoop comes up close, then pulls back into the distance", () => {
    const avatar = new AvatarController(1, { ...awake, world: "space" }, 0);
    avatar.frame(0, env(0));
    avatar.play("swoop", 0);
    const close = scaleOf(avatar.frame(720, env(0)));
    const far = scaleOf(avatar.frame(1584, env(0)));
    expect(close).toBeGreaterThan(1.25);
    expect(far).toBeLessThan(0.9);
  });
});

describe("ambient", () => {
  const hidesFaceWhileSearching = (ambient: ControllerInput["ambient"]) => {
    const avatar = new AvatarController(3, { ...awake, mood: "searching", ambient }, 0);
    for (let now = 0; now < 30_000; now += 16) {
      if (eyesVisible(avatar.frame(now, env(now))) < 0.2) return true;
    }
    return false;
  };

  test("lively avatars spin on their own", () => {
    expect(hidesFaceWhileSearching("lively")).toBe(true);
  });

  test("subtle and off avatars never spin unprompted", () => {
    expect(hidesFaceWhileSearching("subtle")).toBe(false);
    expect(hidesFaceWhileSearching("off")).toBe(false);
  });
});

describe("still frames", () => {
  test("a body change shows the new body at once", () => {
    const avatar = new AvatarController(1, awake, 0);
    const circle = avatar.still(0, env(0)).body;
    avatar.update({ ...awake, body: "hexagon" }, 10);
    const hexagon = new AvatarController(1, { ...awake, body: "hexagon" }, 0).still(0, env(0)).body;
    expect(avatar.still(20, env(0)).body).toBe(hexagon);
    expect(hexagon).not.toBe(circle);
  });
});
