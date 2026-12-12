import { createAttentionBadge, createBadgeArtwork } from "./badge.ts";
import { app, nativeImage, type BrowserWindow, type NativeImage } from "electron";

export function createNativeAttentionBadge(
  getWindow: () => BrowserWindow | undefined,
  atlasPath: string,
) {
  const artwork = createBadgeArtwork(() => nativeImage.createFromPath(atlasPath), renderBadge);
  return createAttentionBadge((label, description) => {
    if (process.platform === "darwin") {
      app.dock?.setBadge(label);
      return;
    }
    if (process.platform === "linux") {
      app.setBadgeCount(label === "99+" ? 100 : Number(label));
      return;
    }
    const window = getWindow();
    if (!window || window.isDestroyed()) return;
    window.setOverlayIcon(artwork(label), description);
  });
}

function renderBadge(atlas: NativeImage, label: string) {
  if (atlas.isEmpty()) throw new Error("Attention badge artwork is missing.");
  const index = label === "99+" ? 99 : Number(label) - 1;
  const frame = atlas.crop({
    x: (index % 10) * 64,
    y: Math.floor(index / 10) * 64,
    width: 64,
    height: 64,
  });
  const image = frame.resize({ width: 16, height: 16, quality: "best" });
  image.addRepresentation({
    scaleFactor: 2,
    buffer: frame.resize({ width: 32, height: 32, quality: "best" }).toPNG(),
  });
  return image;
}
