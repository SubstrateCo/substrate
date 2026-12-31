export const HEX_COLOR = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i;

export function hslToHex(hue: number, saturation: number, lightness: number): string {
  const a = saturation * Math.min(lightness, 1 - lightness);
  const channel = (n: number) => {
    const k = (n + hue / 30) % 12;
    const v = 255 * (lightness - a * Math.max(-1, Math.min(k - 3, 9 - k, 1)));
    return Math.round(Math.min(255, Math.max(0, v)))
      .toString(16)
      .padStart(2, "0");
  };
  return `#${channel(0)}${channel(8)}${channel(4)}`;
}

const LINEAR_CHANNEL = Float64Array.from({ length: 256 }, (_, v) => {
  const c = v / 255;
  return c <= 0.039_28 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
});

export function luminance(hex: string): number {
  const digits = hex.length === 4 ? hex.slice(1).replace(/./g, "$&$&") : hex.slice(1);
  const value = Number.parseInt(digits, 16);
  return (
    0.2126 * (LINEAR_CHANNEL[(value >> 16) & 255] ?? 0) +
    0.7152 * (LINEAR_CHANNEL[(value >> 8) & 255] ?? 0) +
    0.0722 * (LINEAR_CHANNEL[value & 255] ?? 0)
  );
}

export function contrastLuminance(a: number, b: number): number {
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

export function contrast(a: string, b: string): number {
  return contrastLuminance(luminance(a), luminance(b));
}
