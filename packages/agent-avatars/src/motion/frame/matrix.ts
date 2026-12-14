export type Matrix = [a: number, b: number, c: number, d: number, e: number, f: number];

export const transformValue = (value: number) => Math.round(value * 10000) / 10000;

/** Translate, rotate and scale about the floor. Keep SVG's pivot addition order for rounding. */
export function bodyMatrix(
  x: number,
  y: number,
  degrees: number,
  pivot: number,
  sx: number,
  sy: number,
): Matrix {
  const rad = (degrees * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const c = -sin * sy;
  const d = cos * sy;
  return [
    transformValue(cos * sx),
    transformValue(sin === 0 ? 0 : sin * sx),
    transformValue(c === 0 ? 0 : c),
    transformValue(d),
    transformValue(c * -pivot + (-sin * pivot + x)),
    transformValue(d * -pivot + (cos * pivot + y)),
  ];
}

function multiply(l: Matrix, r: Matrix): Matrix {
  const [a, b, c, d, e, f] = l;
  const [ra, rb, rc, rd, re, rf] = r;
  return [
    a * ra + c * rb,
    b * ra + d * rb,
    a * rc + c * rd,
    b * rc + d * rd,
    a * re + c * rf + e,
    b * re + d * rf + f,
  ];
}

export const translation = (x: number, y: number): Matrix => [1, 0, 0, 1, x, y];
export const scaling = (x: number, y = x): Matrix => [x, 0, 0, y, 0, 0];
export function rotation(degrees: number): Matrix {
  const rad = (degrees * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  return [cos, sin, -sin, cos, 0, 0];
}

export function compose(...matrices: Matrix[]): Matrix {
  const out = matrices.reduce(multiply, [1, 0, 0, 1, 0, 0]);
  return [
    transformValue(out[0]),
    transformValue(out[1]),
    transformValue(out[2]),
    transformValue(out[3]),
    transformValue(out[4]),
    transformValue(out[5]),
  ];
}
