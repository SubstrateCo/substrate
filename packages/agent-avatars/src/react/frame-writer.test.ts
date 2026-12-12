import { DEFAULT_CONFIG, resolvePalette } from "../config/resolve.ts";
import { AvatarController } from "../motion/controller.ts";
import { FrameWriter } from "./frame-writer.ts";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { expect, test } from "bun:test";

test("unchanged frames make zero outline style writes; changes clear outlines and particles", async () => {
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
    const controller = new AvatarController(
      1,
      {
        body: "circle",
        eyes: "round",
        mood: "love",
        ambient: "off",
        world: "floor",
        sleepAfter: 0,
        drowsyFor: 0,
        speaking: false,
        level: null,
      },
      0,
    );
    const frame = controller.still(0, { lastActivity: 0, look: null });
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
  } finally {
    await GlobalRegistrator.unregister();
  }
});
