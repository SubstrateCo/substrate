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
  const topLeft = cy - h / 2 + lidLeft * h;
  const topRight = cy - h / 2 + lidRight * h;
  const r = Math.max(
    0,
    Math.min((Math.min(w, h) / 2) * round, (y1 - Math.max(topLeft, topRight)) / 2, w / 2),
  );
  const slope = w === 0 ? 0 : (topRight - topLeft) / w;
  const skew = Number.isFinite(slope) ? slope * r : (topRight - topLeft) * (r / w);
  const x0R = x0 + r;
  const x1R = x1 - r;
  const y1R = y1 - r;
  const tlR = topLeft + r;
  const tlS = topLeft + skew;
  const trS = topRight - skew;
  const trR = topRight + r;

  const tx0 = fmtText(x0);
  const tx1 = fmtText(x1);
  const tx0R = fmtText(x0R);
  const tx1R = fmtText(x1R);
  const ty1 = fmtText(y1);
  const ty1R = fmtText(y1R);
  const ttlR = fmtText(tlR);
  const ttlS = fmtText(tlS);
  const ttrS = fmtText(trS);
  const ttrR = fmtText(trR);
  const tcx0 = fmtText(x0R + (x0 - x0R) * KAPPA);
  const tcx1 = fmtText(x1R + (x1 - x1R) * KAPPA);
  const tcy1 = fmtText(y1R + (y1 - y1R) * KAPPA);

  return `M${tx0} ${ttlR}C${tx0} ${fmtText(tlR + (topLeft - tlR) * KAPPA)} ${tcx0} ${fmtText(tlS + (topLeft - tlS) * KAPPA)} ${tx0R} ${ttlS}L${tx1R} ${ttrS}C${tcx1} ${fmtText(trS + (topRight - trS) * KAPPA)} ${tx1} ${fmtText(trR + (topRight - trR) * KAPPA)} ${tx1} ${ttrR}L${tx1} ${ty1R}C${tx1} ${tcy1} ${tcx1} ${ty1} ${tx1R} ${ty1}L${tx0R} ${ty1}C${tcx0} ${ty1} ${tx0} ${tcy1} ${tx0} ${ty1R}Z`;
}

export function arcEyePath(cx: number, cy: number, w: number, bulge: number): string {
  const halfW = w / 2;
  const endY = fmtText(cy + bulge * 0.3);
  return `M${fmtText(cx - halfW)} ${endY}Q${fmtText(cx)} ${fmtText(cy - bulge)} ${fmtText(cx + halfW)} ${endY}`;
}

export function chevronEyePath(cx: number, cy: number, w: number, h: number, pointsRight: boolean) {
  const dir = pointsRight ? 1 : -1;
  const backX = fmtText(cx - (dir * w) / 2);
  return `M${backX} ${fmtText(cy - h / 2)}L${fmtText(cx + (dir * w) / 2)} ${fmtText(cy)}L${backX} ${fmtText(cy + h / 2)}`;
}

export function heartPath(cx: number, cy: number, size: number): string {
  const x0 = fmtText(cx);
  const xm02 = fmtText(cx + -0.02 * size);
  const xp02 = fmtText(cx + 0.02 * size);
  const xm08 = fmtText(cx + -0.08 * size);
  const xp08 = fmtText(cx + 0.08 * size);
  const xm20 = fmtText(cx + -0.2 * size);
  const xp20 = fmtText(cx + 0.2 * size);
  const xm34 = fmtText(cx + -0.34 * size);
  const xp34 = fmtText(cx + 0.34 * size);
  const xm50 = fmtText(cx + -0.5 * size);
  const xp50 = fmtText(cx + 0.5 * size);
  const y42 = fmtText(cy + 0.42 * size);
  const y36 = fmtText(cy + 0.36 * size);
  const y08 = fmtText(cy + 0.08 * size);
  const ym16 = fmtText(cy + -0.16 * size);
  const ym32 = fmtText(cy + -0.32 * size);
  const ym38 = fmtText(cy + -0.38 * size);
  const ym42 = fmtText(cy + -0.42 * size);
  const ym50 = fmtText(cy + -0.5 * size);
  return `M${x0} ${y42}C${xm08} ${y36} ${xm50} ${y08} ${xm50} ${ym16}C${xm50} ${ym38} ${xm34} ${ym50} ${xm20} ${ym50}C${xm08} ${ym50} ${xm02} ${ym42} ${x0} ${ym32}C${xp02} ${ym42} ${xp08} ${ym50} ${xp20} ${ym50}C${xp34} ${ym50} ${xp50} ${ym38} ${xp50} ${ym16}C${xp50} ${y08} ${xp08} ${y36} ${x0} ${y42}Z`;
}

export function spiralPath(cx: number, cy: number, radius: number, angle: number): string {
  const turns = Math.PI * 3.2;
  const steps = 22;
  let path = `M${fmtText(cx)} ${fmtText(cy)}`;
  for (let i = 1; i <= steps; i++) {
    const t = (i / steps) * turns;
    const r = (radius * i) / steps;
    path += `L${fmtText(cx + r * Math.cos(t + angle))} ${fmtText(cy + r * Math.sin(t + angle))}`;
  }
  return path;
}
