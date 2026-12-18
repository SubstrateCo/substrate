import type { ImageSize } from "./image-viewer-layout";

const maxRememberedImageSizes = 500;
const rememberedImageSizes = new Map<string, ImageSize>();

export function getRememberedImageSize(src: string): ImageSize | undefined {
  return rememberedImageSizes.get(src);
}

export function rememberImageSize(src: string, size: ImageSize) {
  if (!size.width || !size.height) return;
  if (rememberedImageSizes.has(src)) rememberedImageSizes.delete(src);
  rememberedImageSizes.set(src, size);
  if (rememberedImageSizes.size > maxRememberedImageSizes) {
    const oldest = rememberedImageSizes.keys().next().value;
    if (oldest !== undefined) rememberedImageSizes.delete(oldest);
  }
}

export function forgetImageSize(src: string) {
  rememberedImageSizes.delete(src);
}

export function clearRememberedImageSizes() {
  rememberedImageSizes.clear();
}
