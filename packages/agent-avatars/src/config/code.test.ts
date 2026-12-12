import { contrast } from "../color/color.ts";
import {
  decodeAvatarCode,
  encodeAvatarCode,
  readableEyeColors,
  withAvatarChoices,
} from "./code.ts";
import { agentAvatarLook, generateAvatarCode, randomAvatarCode } from "./generate.ts";
import {
  BODIES,
  BODY_COLOR_NAMES,
  BODY_EYES,
  EYE_COLOR_NAMES,
  EYE_STYLES,
  FILLS,
} from "./presets.ts";
import { eyeSurfaceColors, resolvePalette, type AvatarConfig } from "./resolve.ts";
import { describe, expect, test } from "bun:test";

const readable = (config: AvatarConfig) => {
  const eye = resolvePalette(config).eye;
  return eyeSurfaceColors(config).every((surface) => contrast(eye, surface) >= 3);
};

describe("avatar codes", () => {
  test("body digits retain their identities except the retired Lumen, replaced by circle", () => {
    const bodies = [
      "circle",
      "squircle",
      "pill",
      "blob",
      "drop",
      "hexagon",
      "prism",
      "lumen",
    ] as const;
    bodies.forEach((body, index) => {
      expect(decodeAvatarCode(`1${index}0000`)).toEqual({
        body: body === "lumen" ? "circle" : body,
        color: "slate",
        fill: "gradient",
        eyes: "round",
        eyeColor: "white",
      });
    });
  });
  test("stored codes keep their meaning: preset lists only ever grow at the end", () => {
    expect(BODIES.slice(0, 20)).toEqual([
      "circle",
      "squircle",
      "pill",
      "blob",
      "drop",
      "hexagon",
      "prism",
      "lumen",
      "heart",
      "snowflake",
      "crystal",
      "cloud",
      "star",
      "clover",
      "shield",
      "flower",
      "egg",
      "diamond",
      "gear",
      "ghost",
    ]);
    expect(BODY_COLOR_NAMES.slice(0, 11)).toEqual([
      "slate",
      "ink",
      "ocean",
      "teal",
      "moss",
      "lemon",
      "sunset",
      "rose",
      "plum",
      "clay",
      "cloud",
    ]);
    expect(FILLS.slice(0, 2)).toEqual(["gradient", "solid"]);
    expect(EYE_STYLES.slice(0, 6)).toEqual(["round", "tall", "wide", "dot", "square", "curious"]);
    expect(EYE_COLOR_NAMES.slice(0, 6)).toEqual(["white", "cream", "mint", "sky", "amber", "ink"]);
  });

  test("every preset look survives a round trip, replacing retired Lumen", () => {
    for (const body of BODIES) {
      for (const color of BODY_COLOR_NAMES) {
        for (const fill of FILLS) {
          for (const eyes of EYE_STYLES) {
            for (const eyeColor of EYE_COLOR_NAMES) {
              const look = { body, color, fill, eyes, eyeColor };
              const code = encodeAvatarCode(look);
              expect(code).toHaveLength(6);
              expect(decodeAvatarCode(code)).toEqual({
                ...look,
                body: body === "lumen" ? "circle" : body,
              });
            }
          }
        }
      }
    }
  });

  test("rejects malformed codes and unknown presets", () => {
    for (const code of [
      "",
      "100000x",
      "200000",
      "1z0000",
      "10z000",
      "1000z0",
      "10000z",
      "1A0000",
    ]) {
      expect(decodeAvatarCode(code)).toBeNull();
    }
  });

  test("a custom hex colour cannot be stored", () => {
    const look = {
      body: "circle",
      color: "#123456",
      fill: "gradient",
      eyes: "round",
      eyeColor: "white",
    } as const;
    expect(() => encodeAvatarCode(look)).toThrow();
  });

  test("a new agent's code is its generated look", () => {
    for (const seed of ["agent-1", "agent-2", "8c0f2f8e-4a52-4a8e-9a39-3c1b0f7d2a11"]) {
      expect(decodeAvatarCode(generateAvatarCode(seed))).toEqual(agentAvatarLook(seed));
    }
  });
});

describe("withAvatarChoices", () => {
  test("applies the body and colour with the shape's eyes and keeps them readable", () => {
    const start = generateAvatarCode("agent-1");
    const before = decodeAvatarCode(start);
    for (const body of BODIES) {
      for (const color of BODY_COLOR_NAMES) {
        const after = decodeAvatarCode(withAvatarChoices(start, { body, color }) ?? "");
        expect(after).toMatchObject({
          body: body === "lumen" ? "circle" : body,
          color,
          fill: before?.fill,
          eyes: BODY_EYES[body === "lumen" ? "circle" : body],
        });
        expect(after && readable(after)).toBe(true);
      }
    }
  });

  test("gives the same code on every call", () => {
    const start = generateAvatarCode("agent-2");
    expect(withAvatarChoices(start, { color: "lemon" })).toBe(
      withAvatarChoices(start, { color: "lemon" }),
    );
  });

  test("returns null for a malformed code", () => {
    expect(withAvatarChoices("nope", { body: "blob" })).toBeNull();
  });

  test("applies the fill and a readable eye colour with the shape's eyes", () => {
    const start = encodeAvatarCode({
      body: "circle",
      color: "ink",
      fill: "gradient",
      eyes: "round",
      eyeColor: "white",
    });
    expect(
      decodeAvatarCode(withAvatarChoices(start, { fill: "solid", eyeColor: "amber" }) ?? ""),
    ).toMatchObject({
      body: "circle",
      color: "ink",
      fill: "solid",
      eyes: BODY_EYES.circle,
      eyeColor: "amber",
    });
  });

  test("an eye colour that would hide the eyes is replaced by a readable one", () => {
    const start = encodeAvatarCode({
      body: "circle",
      color: "ink",
      fill: "solid",
      eyes: "round",
      eyeColor: "white",
    });
    const after = decodeAvatarCode(withAvatarChoices(start, { eyeColor: "ink" }) ?? "");
    expect(after?.eyeColor).not.toBe("ink");
    expect(after && readable(after)).toBe(true);
    expect(readableEyeColors(start)).not.toContain("ink");
  });
});

describe("randomAvatarCode", () => {
  test("gives a stored preset look with readable eyes, and the same seed gives the same look", () => {
    for (const seed of ["a", "b", "c", "d", "e"]) {
      const look = decodeAvatarCode(randomAvatarCode(seed));
      expect(look).not.toBeNull();
      expect(look && readable(look)).toBe(true);
      if (!look) throw new Error("Expected a valid avatar code.");
      expect(look.eyes).toBe(BODY_EYES[look.body]);
      expect(randomAvatarCode(seed)).toBe(randomAvatarCode(seed));
    }
    expect(new Set(["a", "b", "c", "d", "e"].map(randomAvatarCode)).size).toBeGreaterThan(1);
  });
});
