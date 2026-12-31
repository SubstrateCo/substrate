export const TAU = Math.PI * 2;
export const clamp = (x: number, min: number, max: number) => Math.min(max, Math.max(min, x));
export const clamp01 = (x: number) => clamp(x, 0, 1);
export const shortAngle = (angle: number) => Math.atan2(Math.sin(angle), Math.cos(angle));

export const bump = (p: number, center: number, width: number) =>
  Math.exp(-(((p - center) / width) ** 2));
export const easeInOutSine = (x: number) => -(Math.cos(Math.PI * x) - 1) / 2;
export const easeInOutCubic = (x: number) => (x < 0.5 ? 4 * x ** 3 : 1 - (-2 * x + 2) ** 3 / 2);
export const easeOutCubic = (x: number) => 1 - (1 - x) ** 3;

export const smoothstepUnclamped = (x: number) => x * x * (3 - 2 * x);
export const smoothstep01 = (x: number) => smoothstepUnclamped(clamp01(x));
export const smoothstep = (a: number, b: number, x: number) => smoothstep01((x - a) / (b - a));

export const smootherstep = (x: number) => {
  const p = clamp01(x);
  return p * p * p * (10 - 15 * p + 6 * p * p);
};

export const arch = (p: number, a: number, b: number) =>
  p > a && p < b ? Math.sin(((p - a) / (b - a)) * Math.PI) : 0;
export const window = (p: number, a: number, b: number, c: number, d: number) =>
  smoothstep(a, b, p) * (1 - smoothstep(c, d, p));
export const ring = (s: number, hz: number, decay: number) =>
  s > 0 ? Math.sin(s * hz * TAU) * Math.exp(-s * decay) : 0;
export const wobble = (p: number, cycles: number, power = 1) =>
  Math.sin(p * cycles * TAU) * (1 - p) ** power;
