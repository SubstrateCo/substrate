import { contrast } from "../color/color.ts";
import {
  decodeAvatarCode,
  encodeAvatarCode,
  readableEyeColors,
  withAvatarChoices,
} from "./code.ts";
import { agentAvatarLook, generateAvatarCode } from "./generate.ts";
import {
  AVAILABLE_BODIES,
  BODY_SLOTS,
  BODY_COLOR_NAMES,
  BODY_EYES,
  EYE_COLOR_NAMES,
  EYE_STYLES,
  FILLS,
} from "./presets.ts";
import { resolvePalette, type AvatarConfig } from "./resolve.ts";
import { describe, expect, test } from "bun:test";

const readable = (config: AvatarConfig) => {
  const { body, eye } = resolvePalette(config);
  return contrast(eye, body) >= 3;
};

describe("avatar codes", () => {
  test("unused body slots reject codes without shifting later bodies", () => {
    expect(decodeAvatarCode("170000")).toBeNull();
    expect(decodeAvatarCode("180000")).toEqual({
      body: "heart",
      color: "slate",
      fill: "gradient",
      eyes: "round",
      eyeColor: "white",
    });
  });
  test("stored codes keep their meaning: preset lists only ever grow at the end", () => {
    expect(BODY_SLOTS.slice(0, 20)).toEqual([
      "circle",
      "squircle",
      "pill",
      "blob",
      "drop",
      "hexagon",
      "prism",
      null,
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

  test("every preset look survives a round trip", () => {
    for (const body of AVAILABLE_BODIES) {
      for (const color of BODY_COLOR_NAMES) {
        for (const fill of FILLS) {
          for (const eyes of EYE_STYLES) {
            for (const eyeColor of EYE_COLOR_NAMES) {
              const look = { body, color, fill, eyes, eyeColor };
              const code = encodeAvatarCode(look);
              expect(code).toHaveLength(6);
              expect(decodeAvatarCode(code)).toEqual(look);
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

  test("repeated decodeAvatarCode calls reuse a frozen config and survive cache eviction", () => {
    const firstCode = encodeAvatarCode({
      body: "circle",
      color: "ocean",
      fill: "solid",
      eyes: "round",
      eyeColor: "white",
    });
    const first = decodeAvatarCode(firstCode);
    const second = decodeAvatarCode(firstCode);
    expect(first).not.toBeNull();
    expect(second).toBe(first);
    expect(Object.isFrozen(first)).toBe(true);

    // Fill past the 256-entry cache bound and confirm evicted codes still decode identically.
    let count = 0;
    for (const body of AVAILABLE_BODIES) {
      for (const color of BODY_COLOR_NAMES) {
        for (const eyes of EYE_STYLES) {
          if (count++ > 300) break;
          decodeAvatarCode(
            encodeAvatarCode({ body, color, fill: "solid", eyes, eyeColor: "white" }),
          );
        }
      }
    }
    expect(decodeAvatarCode(firstCode)).toEqual(first);
  });

  test("readableEyeColors returns a fresh array that callers cannot corrupt", () => {
    const code = encodeAvatarCode({
      body: "circle",
      color: "ocean",
      fill: "solid",
      eyes: "round",
      eyeColor: "white",
    });
    const first = readableEyeColors(code);
    const snapshot = [...first];
    first.push("ink");
    expect(readableEyeColors(code)).toEqual(snapshot);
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
    for (const body of AVAILABLE_BODIES) {
      for (const color of BODY_COLOR_NAMES) {
        const after = decodeAvatarCode(withAvatarChoices(start, { body, color }) ?? "");
        expect(after).toMatchObject({
          body,
          color,
          fill: before?.fill,
          eyes: BODY_EYES[body],
        });
        expect(after && readable(after)).toBe(true);
      }
    }
  });

  test("returns null for a malformed code", () => {
    expect(withAvatarChoices("nope", { body: "blob" })).toBeNull();
  });

  test("changing eye colour preserves the stored fill and uses the shape's eyes", () => {
    const start = encodeAvatarCode({
      body: "circle",
      color: "ink",
      fill: "gradient",
      eyes: "round",
      eyeColor: "white",
    });
    expect(decodeAvatarCode(withAvatarChoices(start, { eyeColor: "amber" }) ?? "")).toMatchObject({
      body: "circle",
      color: "ink",
      fill: "gradient",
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

test("generated codes are stable per seed and vary across seeds", () => {
  const seeds = ["a", "b", "c", "d", "e"];
  const codes = seeds.map(generateAvatarCode);
  expect(codes).toEqual(seeds.map(generateAvatarCode));
  expect(new Set(codes).size).toBeGreaterThan(1);
  for (const code of codes) {
    const look = decodeAvatarCode(code);
    if (!look) throw new Error(`Invalid generated code: ${code}`);
    expect(readable(look)).toBe(true);
    expect(look.eyes).toBe(BODY_EYES[look.body]);
  }
});
