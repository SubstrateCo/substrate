export const HEX_COLOR = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i;
export type HexColor = `#${string}`;

export function isHexColor(value: string): value is HexColor {
  return HEX_COLOR.test(value);
}

export function hslToHex(hue: number, saturation: number, lightness: number): HexColor {
  const a = saturation * Math.min(lightness, 1 - lightness);
  const ch = (n: number) => {
    const k = (n + hue / 30) % 12;
    const v = 255 * (lightness - a * Math.max(-1, Math.min(k - 3, 9 - k, 1)));
    return Math.round(Math.min(255, Math.max(0, v)))
      .toString(16)
      .padStart(2, "0");
  };
  return `#${ch(0)}${ch(8)}${ch(4)}`;
}

const lin = (byte: number) => {
  const c = (byte & 255) / 255;
  return c <= 0.039_28 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
};

function luminance(hex: HexColor): number {
  const d = hex.slice(1);
  const v = Number.parseInt(d.length === 3 ? d.replace(/./g, "$&$&") : d, 16);
  return 0.2126 * lin(v >> 16) + 0.7152 * lin(v >> 8) + 0.0722 * lin(v);
}

export function contrast(a: HexColor, b: HexColor): number {
  const la = luminance(a);
  const lb = luminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}
