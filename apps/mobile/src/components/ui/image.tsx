import { enterTiming } from "@substrate/contracts/motion";

import { useReducedMotion } from "@/components/motion/reduced-motion";
import { Image as ExpoImage, type ImageProps as ExpoImageProps } from "expo-image";
import { cssInterop } from "nativewind";

cssInterop(ExpoImage, { className: "style" });

type ImageProps = ExpoImageProps & { className?: string };

/**
 * A remote or local image with memory and disk caching. It fades in over 150ms once loaded,
 * instantly under reduced motion. Name what it shows with `accessibilityLabel`, or pass
 * `accessible={false}` for decoration.
 */
function Image({
  contentFit = "cover",
  cachePolicy = "memory-disk",
  transition,
  ...props
}: ImageProps) {
  const reduced = useReducedMotion();
  return (
    <ExpoImage
      contentFit={contentFit}
      cachePolicy={cachePolicy}
      transition={transition ?? (reduced ? 0 : enterTiming.fadeMs)}
      {...props}
    />
  );
}

export { Image };
export type { ImageProps };
