import { expect, spyOn, test } from "bun:test";

test("importing the package entry point runs no eager trig or geometry setup", async () => {
  const cos = spyOn(Math, "cos");
  const sin = spyOn(Math, "sin");
  try {
    const mod = await import("../index.ts");
    expect(mod.AgentAvatar).toBeDefined();
    expect(cos.mock.calls.length).toBe(0);
    expect(sin.mock.calls.length).toBe(0);
  } finally {
    cos.mockRestore();
    sin.mockRestore();
  }
});

test("loading avatar geometry projects no outlines and repeated bodies reuse their profile", async () => {
  const cos = spyOn(Math, "cos");
  try {
    const { bodyGeometry, bodyRadii, PROFILE_SAMPLES } = await import("./bodies.ts");
    const startup = cos.mock.calls.length;
    const drop = bodyGeometry("drop");
    expect(drop.radii).toHaveLength(PROFILE_SAMPLES);
    expect(drop.bottom).toBeGreaterThan(0);
    cos.mockClear();
    expect(bodyRadii("drop", 100)).toBe(drop.radii);
    expect(bodyGeometry("drop")).toBe(drop);
    expect(cos).not.toHaveBeenCalled();
    expect(startup).toBe(0);
  } finally {
    cos.mockRestore();
  }
});
