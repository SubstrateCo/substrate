import { useState, type ReactNode } from "react";

import { cn } from "cn";

function Image({
  src,
  darkSrc,
  fallback = null,
  alt = "",
  fit = "default",
  layout = "intrinsic",
  onError,
  ...props
}: Omit<React.ComponentProps<"img">, "src" | "className" | "style"> & {
  src?: string | null;
  darkSrc?: string;
  fallback?: ReactNode;
  fit?: "default" | "cover" | "contain";
  layout?: "intrinsic" | "fill" | "bounded" | "fluid";
}) {
  const [failed, setFailed] = useState<string | null>(null);
  if (!src || failed === src) return fallback;
  const image = (source: string, mode?: string) => (
    <img
      data-slot="image"
      src={source}
      alt={alt}
      loading="lazy"
      decoding="async"
      onError={(event) => {
        setFailed(src);
        onError?.(event);
      }}
      {...props}
      className={cn(
        mode,
        // oxlint-disable-next-line shadcn/no-arbitrary-values -- Preserve Radix's image-root context-menu touch-callout suppression without accepting injected style.
        "data-[slot=context-menu-trigger]:select-none data-[slot=context-menu-trigger]:[-webkit-touch-callout:none]",
        fit === "cover" && "object-cover",
        fit === "contain" && "object-contain",
        layout === "fill" && "size-full",
        layout === "bounded" && "h-auto max-h-full w-auto max-w-full",
        // oxlint-disable-next-line shadcn/no-arbitrary-values -- Fluid images inherit the feature frame's approved max-height constraint.
        layout === "fluid" && "h-auto max-h-[inherit] w-full",
      )}
      style={undefined}
    />
  );
  if (!darkSrc) return image(src);
  return (
    <>
      {image(src, "dark:hidden")}
      {image(darkSrc, "hidden dark:block")}
    </>
  );
}

export { Image };
