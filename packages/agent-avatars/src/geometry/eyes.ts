import type { EyeStyle } from "../config/presets.ts";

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

// A pair of open eyes formats 64 coordinates per frame. Share the common
// hundredths across avatars, without retaining arbitrary gesture coordinates.
const LIMIT = 2000;
let coordinates: string[] | undefined;
function eyeText(value: number): string {
  const units = Math.round(value * 100);
  if (!(units >= -LIMIT && units <= LIMIT)) return String(units / 100);
  coordinates ??= Array.from({ length: LIMIT * 2 + 1 }, () => "");
  return (coordinates[units + LIMIT] ||= String(units / 100));
}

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

  const tx0 = eyeText(x0);
  const tx1 = eyeText(x1);
  const tx0R = eyeText(x0R);
  const tx1R = eyeText(x1R);
  const ty1 = eyeText(y1);
  const ty1R = eyeText(y1R);
  const ttlR = eyeText(tlR);
  const ttlS = eyeText(tlS);
  const ttrS = eyeText(trS);
  const ttrR = eyeText(trR);
  const tcx0 = eyeText(x0R + (x0 - x0R) * KAPPA);
  const tcx1 = eyeText(x1R + (x1 - x1R) * KAPPA);
  const tcy1 = eyeText(y1R + (y1 - y1R) * KAPPA);

  return `M${tx0} ${ttlR}C${tx0} ${eyeText(tlR + (topLeft - tlR) * KAPPA)} ${tcx0} ${eyeText(tlS + (topLeft - tlS) * KAPPA)} ${tx0R} ${ttlS}L${tx1R} ${ttrS}C${tcx1} ${eyeText(trS + (topRight - trS) * KAPPA)} ${tx1} ${eyeText(trR + (topRight - trR) * KAPPA)} ${tx1} ${ttrR}L${tx1} ${ty1R}C${tx1} ${tcy1} ${tcx1} ${ty1} ${tx1R} ${ty1}L${tx0R} ${ty1}C${tcx0} ${ty1} ${tx0} ${tcy1} ${tx0} ${ty1R}Z`;
}

export function arcEyePath(cx: number, cy: number, w: number, bulge: number): string {
  const halfW = w / 2;
  const endY = eyeText(cy + bulge * 0.3);
  return `M${eyeText(cx - halfW)} ${endY}Q${eyeText(cx)} ${eyeText(cy - bulge)} ${eyeText(cx + halfW)} ${endY}`;
}

export function chevronEyePath(cx: number, cy: number, w: number, h: number, pointsRight: boolean) {
  const dir = pointsRight ? 1 : -1;
  const backX = eyeText(cx - (dir * w) / 2);
  return `M${backX} ${eyeText(cy - h / 2)}L${eyeText(cx + (dir * w) / 2)} ${eyeText(cy)}L${backX} ${eyeText(cy + h / 2)}`;
}

export function heartPath(cx: number, cy: number, size: number): string {
  const x0 = eyeText(cx);
  const xm02 = eyeText(cx + -0.02 * size);
  const xp02 = eyeText(cx + 0.02 * size);
  const xm08 = eyeText(cx + -0.08 * size);
  const xp08 = eyeText(cx + 0.08 * size);
  const xm20 = eyeText(cx + -0.2 * size);
  const xp20 = eyeText(cx + 0.2 * size);
  const xm34 = eyeText(cx + -0.34 * size);
  const xp34 = eyeText(cx + 0.34 * size);
  const xm50 = eyeText(cx + -0.5 * size);
  const xp50 = eyeText(cx + 0.5 * size);
  const y42 = eyeText(cy + 0.42 * size);
  const y36 = eyeText(cy + 0.36 * size);
  const y08 = eyeText(cy + 0.08 * size);
  const ym16 = eyeText(cy + -0.16 * size);
  const ym32 = eyeText(cy + -0.32 * size);
  const ym38 = eyeText(cy + -0.38 * size);
  const ym42 = eyeText(cy + -0.42 * size);
  const ym50 = eyeText(cy + -0.5 * size);
  return `M${x0} ${y42}C${xm08} ${y36} ${xm50} ${y08} ${xm50} ${ym16}C${xm50} ${ym38} ${xm34} ${ym50} ${xm20} ${ym50}C${xm08} ${ym50} ${xm02} ${ym42} ${x0} ${ym32}C${xp02} ${ym42} ${xp08} ${ym50} ${xp20} ${ym50}C${xp34} ${ym50} ${xp50} ${ym38} ${xp50} ${ym16}C${xp50} ${y08} ${xp08} ${y36} ${x0} ${y42}Z`;
}

export function spiralPath(cx: number, cy: number, radius: number, angle: number): string {
  const turns = Math.PI * 3.2;
  const steps = 22;
  let path = `M${eyeText(cx)} ${eyeText(cy)}`;
  for (let i = 1; i <= steps; i++) {
    const t = (i / steps) * turns;
    const r = (radius * i) / steps;
    path += `L${eyeText(cx + r * Math.cos(t + angle))} ${eyeText(cy + r * Math.sin(t + angle))}`;
  }
  return path;
}
