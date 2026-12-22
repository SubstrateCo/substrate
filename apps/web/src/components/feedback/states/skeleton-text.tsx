import type { CSSProperties } from "react";

import { useDecorativeMotion } from "@/components/motion/use-decorative-motion";
import { cn } from "cn";

export function SkeletonText({
  width = "100%",
  className,
}: {
  width?: CSSProperties["width"];
  className?: string;
}) {
  const animate = useDecorativeMotion();
  return (
    <span
      aria-hidden="true"
      data-slot="skeleton"
      className={cn(
        // oxlint-disable-next-line shadcn/no-arbitrary-values -- The placeholder must follow the surrounding font size.
        "inline-block h-[1em] max-w-full rounded-md bg-muted align-middle",
        animate && "motion-safe:animate-pulse",
        className,
      )}
      // oxlint-disable-next-line shadcn/no-inline-styles -- Width is supplied by the caller at runtime.
      style={{ width }}
    />
  );
}

/** Label and value placeholders for rows in a three-column property grid. */
export function SkeletonPropertyRows({ count }: { count: number }) {
  return Array.from({ length: count }, (_, index) => (
    <div key={index} className="col-span-3 grid grid-cols-subgrid">
      <div className="flex h-lh items-center">
        <SkeletonText />
      </div>
      <div className="col-span-2 flex h-lh items-center">
        <SkeletonText width="70%" />
      </div>
    </div>
  ));
}
