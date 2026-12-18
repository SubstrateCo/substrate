import type { ContextAction } from "@/components/layout/actions/action-context-menu";
import { Copy, Download, Maximize2 } from "lucide-react";
import { toast } from "sonner";

export type ImageSize = { width: number; height: number };

export function fitViewerImage(
  image: ImageSize,
  viewport: ImageSize,
  rotation: number,
  zoom: number,
) {
  const sideways = Math.abs(rotation % 180) === 90;
  const rotatedWidth = sideways ? image.height : image.width;
  const rotatedHeight = sideways ? image.width : image.height;
  const scale =
    rotatedWidth && rotatedHeight
      ? Math.min(viewport.width / rotatedWidth, viewport.height / rotatedHeight, 1) * zoom
      : 0;
  return {
    imageWidth: image.width * scale,
    imageHeight: image.height * scale,
    width: Math.max(viewport.width, rotatedWidth * scale),
    height: Math.max(viewport.height, rotatedHeight * scale),
  };
}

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

/**
 * Copies an image file to the clipboard. Chromium's clipboard takes only PNG, so other formats
 * are redrawn as PNG; an animated GIF copies its first frame.
 */
async function copyImage(url: string, contentType: string) {
  const png = (async () => {
    const response = await fetch(url, { credentials: "same-origin" });
    if (!response.ok) throw new Error("Couldn't load the image");
    const blob = new Blob([await response.blob()], { type: contentType });
    if (contentType === "image/png") return blob;
    const bitmap = await createImageBitmap(blob);
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
    canvas.getContext("2d")?.drawImage(bitmap, 0, 0);
    bitmap.close();
    return canvas.convertToBlob({ type: "image/png" });
  })();
  await navigator.clipboard.write([new ClipboardItem({ "image/png": png })]);
}

function downloadFile(url: string, filename: string) {
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
}

export function imageFileActions({
  href,
  filename,
  contentType,
  onOpen,
}: {
  href: string;
  filename: string;
  contentType: string;
  onOpen?: () => void;
}): ContextAction[] {
  return [
    ...(onOpen ? [{ label: "Open image", icon: Maximize2, onSelect: onOpen }] : []),
    {
      label: "Copy image",
      icon: Copy,
      onSelect: () =>
        void copyImage(href, contentType).then(
          () => toast.success("Image copied"),
          () => toast.error("Couldn’t copy the image. Try downloading it."),
        ),
    },
    { label: "Download image", icon: Download, onSelect: () => downloadFile(href, filename) },
  ];
}
