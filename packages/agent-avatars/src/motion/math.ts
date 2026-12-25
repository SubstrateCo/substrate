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
