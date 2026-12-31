import { DEFAULT_CONFIG, resolvePalette } from "../config/resolve.ts";
import { AvatarController } from "../motion/controller.ts";
import { ENV, INPUT } from "../motion/test-support.ts";
import { collectNodes, FrameWriter } from "./frame-writer.ts";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { expect, spyOn, test } from "bun:test";

test("reuses unchanged outlines and rounded particle transforms across mood changes", async () => {
  GlobalRegistrator.register();
  try {
    const path = () => document.createElementNS("http://www.w3.org/2000/svg", "path");
    const body = path();
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    const writer = new FrameWriter({
      group: document.createElementNS("http://www.w3.org/2000/svg", "g"),
      body,
      eyes: [path(), path()],
      svg,
    });
    const strokes: string[] = [];
    Object.defineProperty(body, "style", {
      value: {
        set stroke(value: string) {
          strokes.push(value);
        },
      },
    });
    const controller = new AvatarController(1, { ...INPUT, mood: "love" }, 0);
    const frame = controller.still(0, ENV);
    const palette = resolvePalette(DEFAULT_CONFIG);
    writer.write(frame, palette, "red");
    const particle = svg.firstElementChild!;
    expect(body.getAttribute("d")).toBe(frame.body);
    expect(particle.getAttribute("d")).toBeTruthy();
    for (let i = 0; i < 30; i++) writer.write(frame, palette, "red");
    expect(strokes).toEqual(["red"]);
    writer.write({ ...frame, particles: [] }, palette, null);
    expect(strokes).toEqual(["red", "none"]);
    expect(body.getAttribute("d")).toBe(frame.body);
    expect(particle.getAttribute("opacity")).toBe("0");
    const surprised = new AvatarController(
      1,
      { ...INPUT, mood: "surprised", ambient: "subtle" },
      0,
    );
    const writes = spyOn(particle, "setAttribute");
    const displayed = new Set<string | null>();
    for (let i = 0; i < 90; i++) {
      writer.write(surprised.frame((i * 1000) / 30, ENV), palette, null);
      displayed.add(particle.getAttribute("transform"));
    }
    expect(displayed.size).toBeGreaterThan(10);
    expect(writes.mock.calls.filter(([name]) => name === "transform")).toHaveLength(22);
  } finally {
    await GlobalRegistrator.unregister();
  }
});

test("skips frame diffing on identical frames and skips rewriting unchanged particle styles on reuse", async () => {
  GlobalRegistrator.register();
  try {
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    const group = document.createElementNS("http://www.w3.org/2000/svg", "g");
    group.setAttribute("data-part", "group");
    const body = document.createElementNS("http://www.w3.org/2000/svg", "path");
    body.setAttribute("data-part", "body");
    const eyeL = document.createElementNS("http://www.w3.org/2000/svg", "path");
    eyeL.setAttribute("data-part", "eye");
    const eyeR = document.createElementNS("http://www.w3.org/2000/svg", "path");
    eyeR.setAttribute("data-part", "eye");
    group.append(body, eyeL, eyeR);
    svg.append(group);

    const writer = new FrameWriter(collectNodes(svg));
    const controller = new AvatarController(1, { ...INPUT, mood: "love" }, 0);
    const baseFrame = controller.still(0, ENV);
    let eyeReads = 0;
    const frame = {
      ...baseFrame,
      get eyes() {
        eyeReads++;
        return baseFrame.eyes;
      },
    };
    const palette = resolvePalette(DEFAULT_CONFIG);
    writer.write(frame, palette, null);
    eyeReads = 0;
    for (let i = 0; i < 50; i++) writer.write(frame, palette, null);
    expect(eyeReads).toBe(0);

    // Changing palette still runs the diff even with the same frame reference.
    const nextPalette: typeof palette = { ...palette, eye: "#000000" };
    writer.write(frame, nextPalette, null);
    expect(eyeReads).toBeGreaterThan(0);
    expect(eyeL.getAttribute("fill")).toBe("#000000");

    // Hiding particles then re-showing the same kind reuses the existing path geometry and paint.
    const particle = svg.querySelector('[data-part="particle"]')!;
    const particleWrites = spyOn(particle, "setAttribute");
    writer.write({ ...baseFrame, particles: [] }, nextPalette, null);
    expect(particle.getAttribute("opacity")).toBe("0");
    particleWrites.mockClear();
    writer.write(baseFrame, nextPalette, null);
    const attrNames = particleWrites.mock.calls.map(([name]) => name);
    expect(attrNames).toContain("opacity");
    expect(attrNames).not.toContain("d");
    expect(attrNames).not.toContain("fill");
    expect(attrNames).not.toContain("stroke");
  } finally {
    await GlobalRegistrator.unregister();
  }
});
