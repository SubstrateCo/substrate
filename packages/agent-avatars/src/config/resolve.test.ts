import { DEFAULT_CONFIG, resolveConfig, resolvePalette, type AvatarConfig } from "./resolve.ts";
import { describe, expect, test } from "bun:test";

describe("resolveConfig", () => {
  test("fills defaults for omitted fields while keeping valid presets and hex colours", () => {
    expect(resolveConfig({})).toEqual(DEFAULT_CONFIG);
    expect(resolveConfig({ body: "circle" })).toEqual({
      ...DEFAULT_CONFIG,
      body: "circle",
    });
    expect(
      resolveConfig({
        body: "star",
        color: "#AbC",
        fill: "gradient",
        eyes: "curious",
        eyeColor: "#11aA22",
      }),
    ).toEqual({
      body: "star",
      color: "#AbC",
      fill: "gradient",
      eyes: "curious",
      eyeColor: "#11aA22",
    });
  });

  test("falls back to defaults for invalid strings and non-string runtime values", () => {
    // SAFETY: Deliberately simulate stored JSON settings that violate AvatarConfig's declared type.
    const invalidStrings = JSON.parse(
      '{"body":"not-a-shape","color":"javascript:alert(1)","fill":"__proto__","eyes":"unknown-eyes","eyeColor":"#12345"}',
    ) as Partial<AvatarConfig>;
    expect(resolveConfig(invalidStrings)).toEqual(DEFAULT_CONFIG);

    // SAFETY: Deliberately simulate non-string JSON values to verify defensive fallback.
    const nonStrings = JSON.parse(
      '{"body":null,"color":123,"fill":true,"eyes":{},"eyeColor":[]}',
    ) as Partial<AvatarConfig>;
    expect(resolveConfig(nonStrings)).toEqual(DEFAULT_CONFIG);

    // SAFETY: Deliberately supply a non-string with a hex toString() to ensure RegExp.test coercion is blocked.
    const coercingObject = Object.assign(Object.create(null), {
      color: { toString: () => "#ffffff" },
      eyeColor: { toString: () => "#000" },
    }) as Partial<AvatarConfig>;
    expect(resolveConfig(coercingObject)).toEqual(DEFAULT_CONFIG);
  });
});

describe("resolvePalette", () => {
  test("an invalid eye color falls back to white without losing the custom body color", () => {
    // SAFETY: Deliberately supply an invalid stored eye color to verify defensive fallback.
    const config = resolveConfig(
      JSON.parse('{"color":"#7c5cff","eyeColor":"javascript:alert(1)"}') as Partial<AvatarConfig>,
    );
    expect(resolvePalette(config)).toEqual({
      body: "#7c5cff",
      eye: resolvePalette(DEFAULT_CONFIG).eye,
    });
  });

  test("a solid fill uses one colour for the whole body", () => {
    const palette = resolvePalette(resolveConfig({ color: "ocean", fill: "solid" }));
    expect(palette.body).toBe("#2f6fe4");
  });

  test("stored gradient looks now use the same flat palette as solid looks", () => {
    expect(resolvePalette(resolveConfig({ fill: "gradient" }))).toEqual(
      resolvePalette(resolveConfig({ fill: "solid" })),
    );
  });

  test("custom colors stay flat", () => {
    const palette = resolvePalette(resolveConfig({ color: "#ff8800", fill: "gradient" }));
    expect(palette.body).toBe("#ff8800");
  });
});
