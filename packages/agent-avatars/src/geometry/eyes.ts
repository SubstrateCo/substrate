import type { EyeStyle } from "../config/presets.ts";
import { fmtText } from "./path.ts";

export interface EyeDimensions {
  w: number;
  h: number;
  round: number;
  spread: number;
  scaleL: number;
  scaleR: number;
}

export const EYE_DIMENSIONS: Record<EyeStyle, EyeDimensions> = {
  round: { w: 0.24, h: 0.24, round: 1, spread: 0.36, scaleL: 1, scaleR: 1 },
  tall: { w: 0.19, h: 0.34, round: 1, spread: 0.34, scaleL: 1, scaleR: 1 },
  wide: { w: 0.3, h: 0.19, round: 1, spread: 0.39, scaleL: 1, scaleR: 1 },
  dot: { w: 0.15, h: 0.15, round: 1, spread: 0.32, scaleL: 1, scaleR: 1 },
  square: { w: 0.25, h: 0.25, round: 0.42, spread: 0.37, scaleL: 1, scaleR: 1 },
  curious: { w: 0.24, h: 0.24, round: 1, spread: 0.36, scaleL: 1.22, scaleR: 0.84 },
};

const KAPPA = 0.5523;
const f = fmtText;
const k = (from: number, to: number) => f(from + (to - from) * KAPPA);

export function openEyePath(
  cx: number,
  cy: number,
  w: number,
  h: number,
  round: number,
  lidLeft: number,
  lidRight: number,
): string {
  const x0 = cx - w / 2;
  const x1 = cx + w / 2;
  const y1 = cy + h / 2;
  const tl = cy - h / 2 + lidLeft * h;
  const tr = cy - h / 2 + lidRight * h;
  const r = Math.max(0, Math.min((Math.min(w, h) / 2) * round, (y1 - Math.max(tl, tr)) / 2, w / 2));
  const skew = w === 0 ? 0 : (tr - tl) * (r / w);
  const x0R = x0 + r;
  const x1R = x1 - r;
  const y1R = y1 - r;
  return `M${f(x0)} ${f(tl + r)}C${f(x0)} ${k(tl + r, tl)} ${k(x0R, x0)} ${k(tl + skew, tl)} ${f(x0R)} ${f(tl + skew)}L${f(x1R)} ${f(tr - skew)}C${k(x1R, x1)} ${k(tr - skew, tr)} ${f(x1)} ${k(tr + r, tr)} ${f(x1)} ${f(tr + r)}L${f(x1)} ${f(y1R)}C${f(x1)} ${k(y1R, y1)} ${k(x1R, x1)} ${f(y1)} ${f(x1R)} ${f(y1)}L${f(x0R)} ${f(y1)}C${k(x0R, x0)} ${f(y1)} ${f(x0)} ${k(y1R, y1)} ${f(x0)} ${f(y1R)}Z`;
}

export function arcEyePath(cx: number, cy: number, w: number, bulge: number): string {
  const halfW = w / 2;
  const endY = f(cy + bulge * 0.3);
  return `M${f(cx - halfW)} ${endY}Q${f(cx)} ${f(cy - bulge)} ${f(cx + halfW)} ${endY}`;
}

export function chevronEyePath(cx: number, cy: number, w: number, h: number, pointsRight: boolean) {
  const dir = pointsRight ? 1 : -1;
  const backX = f(cx - (dir * w) / 2);
  return `M${backX} ${f(cy - h / 2)}L${f(cx + (dir * w) / 2)} ${f(cy)}L${backX} ${f(cy + h / 2)}`;
}

export function heartPath(cx: number, cy: number, size: number): string {
  const p = (dx: number, dy: number) => `${f(cx + dx * size)} ${f(cy + dy * size)}`;
  return `M${p(0, 0.42)}C${p(-0.08, 0.36)} ${p(-0.5, 0.08)} ${p(-0.5, -0.16)}C${p(-0.5, -0.38)} ${p(-0.34, -0.5)} ${p(-0.2, -0.5)}C${p(-0.08, -0.5)} ${p(-0.02, -0.42)} ${p(0, -0.32)}C${p(0.02, -0.42)} ${p(0.08, -0.5)} ${p(0.2, -0.5)}C${p(0.34, -0.5)} ${p(0.5, -0.38)} ${p(0.5, -0.16)}C${p(0.5, 0.08)} ${p(0.08, 0.36)} ${p(0, 0.42)}Z`;
}

export function spiralPath(cx: number, cy: number, radius: number, angle: number): string {
  let path = `M${f(cx)} ${f(cy)}`;
  for (let i = 1; i <= 22; i++) {
    const t = (i / 22) * Math.PI * 3.2;
    const r = (radius * i) / 22;
    path += `L${f(cx + r * Math.cos(t + angle))} ${f(cy + r * Math.sin(t + angle))}`;
  }
  return path;
}
