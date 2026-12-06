import { useContext, type ReactNode } from "react";
import { createPortal } from "react-dom";

import { FloatingNoticeContext } from "./floating-notice-context";
import { cn } from "cn";

/** The positioned layer that `FloatingNotice` renders into. Place it in a `relative` container. */
export function FloatingNoticeLayer({ ref }: { ref: (element: HTMLDivElement | null) => void }) {
  return (
    <div
      ref={ref}
      className="pointer-events-none absolute inset-x-0 top-3 z-40 flex flex-col items-center gap-2 px-3"
    />
  );
}

/**
 * A shell-level notice, such as an incoming call or blocked audio, that appears after the page has
 * rendered. It floats in the shell's notice layer, so the page does not move.
 */
export function FloatingNotice({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) {
  const layer = useContext(FloatingNoticeContext);
  const notice = (
    <div
      className={cn(
        "pointer-events-auto w-full max-w-xl overflow-hidden rounded-lg border bg-popover text-popover-foreground shadow-lg",
        className,
      )}
    >
      {children}
    </div>
  );
  return layer ? createPortal(notice, layer) : notice;
}
