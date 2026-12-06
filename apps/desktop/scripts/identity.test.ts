import { desktopIdentity } from "@substrate/contracts/desktop/identity";

import config from "../package.json" with { type: "json" };
import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { inflateSync } from "node:zlib";

function decodePng(png: Buffer) {
  const size = png.readUInt32BE(16);
  expect(png.readUInt32BE(20)).toBe(size);
  expect(png.readUInt8(24)).toBe(8);
  expect(png.readUInt8(25)).toBe(6);
  const chunks: Buffer[] = [];
  for (let offset = 8; offset < png.length;) {
    const length = png.readUInt32BE(offset);
    if (png.toString("ascii", offset + 4, offset + 8) === "IDAT")
      chunks.push(png.subarray(offset + 8, offset + 8 + length));
    offset += length + 12;
  }
  const raw = inflateSync(Buffer.concat(chunks));
  const stride = size * 4;
  const pixels = Buffer.alloc(size * stride);
  const filters = Array.from({ length: size }, (_, y) => raw[y * (stride + 1)]!);
  expect(filters.filter((filter) => filter > 4)).toEqual([]);
  // The suite runs this on large icons under load, so the loop allocates nothing per byte.
  for (let y = 0; y < size; y++) {
    const filter = filters[y]!;
    for (let x = 0; x < stride; x++) {
      const index = y * stride + x;
      const left = x >= 4 ? pixels[index - 4]! : 0;
      const up = y > 0 ? pixels[index - stride]! : 0;
      const corner = x >= 4 && y > 0 ? pixels[index - stride - 4]! : 0;
      pixels[index] = (raw[y * (stride + 1) + 1 + x]! + predict(filter, left, up, corner)) & 255;
    }
  }
  return { size, pixels };
}

function predict(filter: number, left: number, up: number, corner: number) {
  if (filter === 0) return 0;
  if (filter === 1) return left;
  if (filter === 2) return up;
  if (filter === 3) return Math.floor((left + up) / 2);
  const prediction = left + up - corner;
  const toLeft = Math.abs(prediction - left);
  const toUp = Math.abs(prediction - up);
  const toCorner = Math.abs(prediction - corner);
  if (toLeft <= toUp && toLeft <= toCorner) return left;
  return toUp <= toCorner ? up : corner;
}

function decodeArgb(data: Buffer, size: number) {
  expect(data.toString("ascii", 0, 4)).toBe("ARGB");
  const planar = Buffer.alloc(size * size * 4);
  let written = 0;
  let offset = 4;
  while (written < planar.length && offset < data.length) {
    const control = data[offset++]!;
    // Runs count in full, so one that overflows the image fails the length check below.
    if (control < 128) {
      data.copy(planar, written, offset, offset + control + 1);
      written += control + 1;
      offset += control + 1;
    } else {
      planar.fill(data[offset++]!, written, Math.min(written + control - 125, planar.length));
      written += control - 125;
    }
  }
  expect(written).toBe(planar.length);
  const pixels = Buffer.alloc(planar.length);
  for (let pixel = 0; pixel < size * size; pixel++) {
    for (const [channel, plane] of [1, 2, 3, 0].entries()) {
      pixels[pixel * 4 + channel] = planar[plane * size * size + pixel]!;
    }
  }
  return { size, pixels };
}

function expectMacIconPadding({ size, pixels }: { size: number; pixels: Buffer }) {
  const padding = Math.round(size * 0.1);
  let borderAlpha = 0;
  let visible = false;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const alpha = pixels[(y * size + x) * 4 + 3]!;
      const horizontalBorder = x < padding || x >= size - padding;
      const verticalBorder = y < padding || y >= size - padding;
      if (horizontalBorder || verticalBorder) borderAlpha = Math.max(borderAlpha, alpha);
      visible ||= alpha > 0;
    }
  }
  expect(borderAlpha).toBe(0);
  expect(visible).toBe(true);
}

test("the installer and packaged runtime use the same production identity", () => {
  const identity = desktopIdentity(true);
  expect(config.build.appId).toBe(identity.appId);
  expect(config.build.productName).toBe(identity.name);
  expect(config.build.protocols.flatMap((protocol) => protocol.schemes)).toEqual([identity.scheme]);
});

test("the Windows app icon includes taskbar and tray resolutions", () => {
  const icon = readFileSync(new URL(`../${config.build.win.icon}`, import.meta.url));
  expect(icon.readUInt16LE(2)).toBe(1);
  const sizes = Array.from({ length: icon.readUInt16LE(4) }, (_, index) => {
    const entry = 6 + index * 16;
    const width = icon.readUInt8(entry) || 256;
    const height = icon.readUInt8(entry + 1) || 256;
    expect(height).toBe(width);
    const offset = icon.readUInt32LE(entry + 12);
    const length = icon.readUInt32LE(entry + 8);
    expect(offset + length).toBeLessThanOrEqual(icon.length);
    return width;
  });
  expect(sizes).toEqual(expect.arrayContaining([16, 20, 24, 32, 40, 48, 64, 128, 256]));
});

test("the macOS bundle icon includes Dock and Finder resolutions", () => {
  const icon = readFileSync(new URL(`../${config.build.mac.icon}`, import.meta.url));
  expect(icon.toString("ascii", 0, 4)).toBe("icns");
  expect(icon.readUInt32BE(4)).toBe(icon.length);
  const types: string[] = [];
  let offset = 8;
  while (offset < icon.length) {
    types.push(icon.toString("ascii", offset, offset + 4));
    const length = icon.readUInt32BE(offset + 4);
    expect(length).toBeGreaterThan(8);
    offset += length;
  }
  expect(offset).toBe(icon.length);
  // PNG in icp4/icp5 renders as scrambled pixels in small macOS application icons.
  expect(types).toEqual(["ic04", "ic05", "ic11", "ic12", "ic07", "ic08", "ic09"]);
});

test("the macOS Dock and bundle icons have transparent outer padding", () => {
  const dock = readFileSync(new URL("../assets/icon-mac.png", import.meta.url));
  expectMacIconPadding(decodePng(dock));
  const bundle = readFileSync(new URL(`../${config.build.mac.icon}`, import.meta.url));
  let largest: Buffer | undefined;
  let small: Buffer | undefined;
  let retina: Buffer | undefined;
  for (let offset = 8; offset < bundle.length;) {
    const type = bundle.toString("ascii", offset, offset + 4);
    const length = bundle.readUInt32BE(offset + 4);
    largest = bundle.subarray(offset + 8, offset + length);
    const image =
      type === "ic04" || type === "ic05"
        ? decodeArgb(largest, type === "ic04" ? 16 : 32)
        : decodePng(largest);
    expectMacIconPadding(image);
    if (type === "ic04" || type === "ic05") {
      // Check the decoded artwork, not just an ICNS header or transparent frame.
      const pixel = (x: number, y: number) => [
        ...image.pixels.subarray((y * image.size + x) * 4, (y * image.size + x) * 4 + 4),
      ];
      const blue = pixel(image.size / 2, image.size / 4);
      expect(blue[0]).toBeGreaterThanOrEqual(24);
      expect(blue[0]).toBeLessThanOrEqual(27);
      expect(blue.slice(1)).toEqual([93, 170, 255]);
      const white = pixel((image.size * 3) / 8, (image.size * 3) / 8);
      expect(Math.min(...white)).toBeGreaterThanOrEqual(245);
    }
    if (type === "ic05") small = image.pixels;
    if (type === "ic11") {
      expect(image.size).toBe(32);
      retina = image.pixels;
    }
    if (type === "ic12") expect(image.size).toBe(64);
    offset += length;
  }
  expect(small).toEqual(retina);
  expect(dock.equals(largest!)).toBe(true);
});

test("the macOS menu-bar template has standard and Retina assets", () => {
  for (const [name, size] of [
    ["trayTemplate.png", 22],
    ["trayTemplate@2x.png", 44],
  ] as const) {
    const icon = readFileSync(new URL(`../assets/${name}`, import.meta.url));
    expect(icon.toString("ascii", 1, 4)).toBe("PNG");
    expect(icon.readUInt32BE(16)).toBe(size);
    expect(icon.readUInt32BE(20)).toBe(size);
    expect(icon.readUInt8(25)).toBe(6);
  }
});
