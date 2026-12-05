import { avatarConfigSchema, DEFAULT_CONFIG, resolvePalette } from "./resolve.ts";
import { describe, expect, test } from "bun:test";

describe("avatarConfigSchema", () => {
  test("retired Lumen configurations render as circle", () => {
    expect(avatarConfigSchema.parse({ body: "lumen" }).body).toBe("circle");
  });
  test("replaces unknown or malformed values with the defaults", () => {
    expect(
      avatarConfigSchema.parse({
        body: "triangle",
        color: "#12345",
        fill: 3,
        eyes: null,
        eyeColor: "javascript:alert(1)",
        secondaryColor: "red",
      }),
    ).toEqual(DEFAULT_CONFIG);
  });

  test("keeps preset names and hex colours", () => {
    expect(
      avatarConfigSchema.parse({
        body: "drop",
        color: "#7c5cff",
        secondaryColor: "#123",
        fill: "solid",
        eyes: "wide",
        eyeColor: "mint",
      }),
    ).toEqual({
      body: "drop",
      color: "#7c5cff",
      secondaryColor: "#123",
      fill: "solid",
      eyes: "wide",
      eyeColor: "mint",
    });
  });
});

describe("resolvePalette", () => {
  test("a solid fill uses one colour for the whole body", () => {
    const palette = resolvePalette({ ...DEFAULT_CONFIG, color: "ocean", fill: "solid" });
    expect(palette.from).toBe(palette.to);
    expect(palette.from).toBe("#2f6fe4");
  });

  test("stored gradient looks now use the same flat palette as solid looks", () => {
    expect(resolvePalette({ ...DEFAULT_CONFIG, fill: "gradient" })).toEqual(
      resolvePalette({ ...DEFAULT_CONFIG, fill: "solid" }),
    );
  });

  test("custom colors stay flat even with a secondary color", () => {
    const palette = resolvePalette({
      ...DEFAULT_CONFIG,
      color: "#ff8800",
      secondaryColor: "#220044",
      fill: "gradient",
    });
    expect(palette.from).toBe("#ff8800");
    expect(palette.to).toBe("#ff8800");
  });
});
