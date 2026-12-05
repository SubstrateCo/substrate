import type { ParticleKind } from "../motion/pose.ts";

export const FRAGMENT_SLOTS = [0, 1, 2] as const;

export const LAYERS = {
  outlineWidth: 1.2,
  particleStrokeWidth: 1.6,
} as const;

interface ParticleStyle {
  d: string;
  stroked: boolean;
  color: string;
}

export const PARTICLES: Record<ParticleKind, ParticleStyle> = {
  z: { d: "M-3 -3.2H3L-3 3.2H3", stroked: true, color: "currentColor" },
  heart: {
    d: "M0 3.4C-.7 2.9-4 .7-4-1.3-4-3-2.7-4-1.6-4-.7-4-.2-3.4 0-2.6.2-3.4.7-4 1.6-4 2.7-4 4-3 4-1.3 4 .7.7 2.9 0 3.4Z",
    stroked: false,
    color: "#ff5d8f",
  },
  question: {
    d: "M-2.6-2.6C-2.6-6 2.8-6 2.8-2.6 2.8-.4 0-.6 0 1.8M0 4.8V4.9",
    stroked: true,
    color: "currentColor",
  },
  exclaim: { d: "M0-5.2V1.4M0 4.6V4.7", stroked: true, color: "currentColor" },
  dots: {
    d: "M-1.6 0A1.6 1.6 0 1 0 1.6 0 1.6 1.6 0 1 0-1.6 0Z",
    stroked: false,
    color: "currentColor",
  },
  sweat: {
    d: "M0-4.2C1.6-1.6 3 .2 3 1.6A3 3 0 0 1-3 1.6C-3 .2-1.6-1.6 0-4.2Z",
    stroked: false,
    color: "#7cc8ff",
  },
};
