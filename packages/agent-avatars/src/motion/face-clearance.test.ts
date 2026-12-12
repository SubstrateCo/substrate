import { AVAILABLE_GESTURES, EYE_STYLES, MOODS, WORLDS } from "../config/presets.ts";
import { bodyGeometry } from "../geometry/bodies.ts";
import { AvatarController, type ControllerInput } from "./controller.ts";
import { BODY_RADIUS } from "./frame/frame.ts";
import { expect, test } from "bun:test";

test.each([
  "heart",
  "snowflake",
  "crystal",
  "star",
  "clover",
  "flower",
  "diamond",
  "gear",
  "ghost",
] as const)(
  "%s keeps complete eyes and strokes inside its face-bearing core during states, gestures, and wide gazes",
  (body) => {
    const profile = bodyGeometry(body);
    const core = (profile.faceRadius ?? Math.min(...profile.radii)) * BODY_RADIUS;
    let worst = 0;
    for (const world of WORLDS) {
      for (const eyes of EYE_STYLES) {
        for (const mood of MOODS) {
          const input: ControllerInput = {
            body,
            world,
            eyes,
            mood,
            ambient: "off",
            sleepAfter: 0,
            drowsyFor: 0,
            speaking: mood === "listening",
            level: null,
          };
          const avatar = new AvatarController(12, input, 0);
          for (let now = 0; now <= 3200; now += 64) {
            if (now === 512)
              avatar.play(
                AVAILABLE_GESTURES[MOODS.indexOf(mood) % AVAILABLE_GESTURES.length]!,
                now,
              );
            const frame = avatar.frame(now, {
              lastActivity: now,
              look: { x: Math.cos(now / 180), y: Math.sin(now / 180) },
            });
            for (const eye of frame.eyes) {
              // Eye paths use absolute M/L/Q/C commands. Keeping their control points
              // inside this disk also keeps each curve inside it.
              const coords = Array.from(eye.d.matchAll(/-?\d+(?:\.\d+)?/g), (match) =>
                Number(match[0]),
              );
              for (let i = 0; i < coords.length; i += 2) {
                const reach =
                  Math.hypot(coords[i]!, coords[i + 1]!) + (eye.stroked ? eye.strokeWidth / 2 : 0);
                worst = Math.max(worst, reach);
              }
            }
          }
        }
      }
    }
    expect(worst).toBeGreaterThan(core * 0.5);
    expect(worst).toBeLessThan(core);
  },
);
