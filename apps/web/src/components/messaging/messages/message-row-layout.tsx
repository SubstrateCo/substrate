import type { ReactNode } from "react";

import { useMessageLongPress } from "./use-message-long-press";
import { enterMotion } from "@/components/motion/motion";
import { cn } from "cn";

export type MessageRowAuthor = { avatar: ReactNode; byline: ReactNode } | { continued: string };

export function MessageRowLayout({
  author,
  children,
  toolbar,
  touchActions,
  onLongPress,
  actionsOpen = false,
  highlighted = false,
  arriving = false,
}: {
  author: MessageRowAuthor;
  children: ReactNode;
  toolbar?: ReactNode;
  /** The touch-only button that opens the actions sheet. */
  touchActions?: ReactNode;
  onLongPress?: () => void;
  actionsOpen?: boolean;
  highlighted?: boolean;
  arriving?: boolean;
}) {
  const continued = "continued" in author;
  const longPress = useMessageLongPress(onLongPress);
  return (
    <article
      {...longPress}
      data-actions-open={actionsOpen || undefined}
      aria-label={continued ? author.continued : undefined}
      className={cn(
        "group/message relative flex w-full gap-3 px-4 hover:bg-row-hover has-data-[state=open]:bg-row-hover",
        // A hold opens the actions sheet, so the browser's own text selection and callout
        // must not start. Copy text in the sheet replaces selection.
        "data-actions-open:bg-row-selected data-pressing:bg-row-hover pointer-coarse:select-none pointer-coarse:touch-callout-none",
        touchActions && "pointer-coarse:pr-12",
        continued ? "py-0.5" : "pt-2 pb-0.5",
        highlighted &&
          "bg-row-selected before:absolute before:inset-y-0 before:left-0 before:w-0.5 before:bg-primary hover:bg-row-selected",
        arriving && enterMotion.fade,
      )}
    >
      <div data-slot="message-gutter" className="flex w-9 shrink-0 justify-end">
        {!continued && author.avatar}
      </div>
      <div className="min-w-0 flex-1">
        {!continued && (
          <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">{author.byline}</div>
        )}
        {children}
        {toolbar}
      </div>
      {touchActions && (
        <div className="absolute top-0 right-1 hidden pointer-coarse:block">{touchActions}</div>
      )}
    </article>
  );
}
