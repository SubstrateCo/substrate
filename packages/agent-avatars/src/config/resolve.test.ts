import { DEFAULT_CONFIG, resolveConfig, resolvePalette } from "./resolve.ts";
import { describe, expect, test } from "bun:test";

describe("resolvePalette", () => {
  test("an invalid eye color falls back to white without losing the custom body color", () => {
    const config = resolveConfig({ color: "#7c5cff", eyeColor: "javascript:alert(1)" });
    expect(resolvePalette(config)).toEqual({ body: "#7c5cff", eye: "#ffffff" });
  });

  test("a solid fill uses one colour for the whole body", () => {
    const palette = resolvePalette({ ...DEFAULT_CONFIG, color: "ocean", fill: "solid" });
    expect(palette.body).toBe("#2f6fe4");
  });

  test("stored gradient looks now use the same flat palette as solid looks", () => {
    expect(resolvePalette({ ...DEFAULT_CONFIG, fill: "gradient" })).toEqual(
      resolvePalette({ ...DEFAULT_CONFIG, fill: "solid" }),
    );
  });

  test("custom colors stay flat", () => {
    const palette = resolvePalette({
      ...DEFAULT_CONFIG,
      color: "#ff8800",
      fill: "gradient",
    });
    expect(palette.body).toBe("#ff8800");
  });
});
