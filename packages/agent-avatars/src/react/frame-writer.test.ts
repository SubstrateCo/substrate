import { DEFAULT_CONFIG, resolvePalette } from "../config/resolve.ts";
import { AvatarController } from "../motion/controller.ts";
import { FrameWriter } from "./frame-writer.ts";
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
    const surprised = new AvatarController(
      1,
      {
        body: "circle",
        eyes: "round",
        mood: "surprised",
        ambient: "subtle",
        world: "floor",
        sleepAfter: 0,
        drowsyFor: 0,
        speaking: false,
        level: null,
      },
      0,
    );
    const writes = spyOn(particle, "setAttribute");
    const displayed = new Set<string | null>();
    for (let i = 0; i < 90; i++) {
      writer.write(
        surprised.frame((i * 1000) / 30, { lastActivity: 0, look: null }),
        palette,
        null,
      );
      displayed.add(particle.getAttribute("transform"));
    }
    expect(displayed.size).toBeGreaterThan(10);
    expect(writes.mock.calls.filter(([name]) => name === "transform")).toHaveLength(22);
  } finally {
    await GlobalRegistrator.unregister();
  }
});
