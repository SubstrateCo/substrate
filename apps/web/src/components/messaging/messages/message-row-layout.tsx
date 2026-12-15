import { type CSSProperties, type ReactNode } from "react";

import { useMessageTouch } from "./use-message-touch";
import { enterMotion } from "@/components/motion/motion";
import { useMediaQuery } from "@/hooks/use-media-query";
import { cn } from "cn";
import { Reply } from "lucide-react";

type MessageRowAuthor = { avatar: ReactNode; byline: ReactNode } | { continued: string };

export function MessageRowLayout({
  author,
  children,
  toolbar,
  touchActions,
  onLongPress,
  onReply,
  actionsOpen = false,
  highlighted = false,
  arriving = false,
}: {
  author: MessageRowAuthor;
  children: ReactNode;
  toolbar?: ReactNode;
  /** The touch-only button that opens the actions sheet, for keyboards and screen readers. */
  touchActions?: ReactNode;
  onLongPress?: () => void;
  onReply?: () => void;
  actionsOpen?: boolean;
  highlighted?: boolean;
  arriving?: boolean;
}) {
  const continued = "continued" in author;
  const touch = useMediaQuery("(pointer: coarse)");
  const gesture = useMessageTouch({
    onLongPress: touch && !actionsOpen ? onLongPress : undefined,
    onReply: touch && !actionsOpen ? onReply : undefined,
  });
  const feedbackStyle: CSSProperties & { "--reply-opacity": number } = {
    "--reply-opacity": Math.min(1, gesture.distance / 72),
  };
  const swipeStyle: CSSProperties & { "--reply-offset": string } = {
    "--reply-offset": `${gesture.distance}px`,
  };
  return (
    <div className="relative pointer-coarse:overflow-x-clip">
      {!!gesture.distance && (
        <div
          aria-hidden="true"
          className={cn(
            "pointer-events-none absolute inset-y-0 left-4 flex items-center opacity-(--reply-opacity)",
            gesture.ready ? "text-primary" : "text-muted-foreground",
          )}
          style={feedbackStyle}
        >
          <Reply className="size-5" />
        </div>
      )}
      <article
        {...gesture.handlers}
        style={swipeStyle}
        data-actions-open={actionsOpen || undefined}
        aria-label={continued ? author.continued : undefined}
        className={cn(
          "group/message relative flex w-full gap-3 px-4 hover:bg-row-hover has-data-[state=open]:bg-row-hover",
          "data-actions-open:bg-row-selected data-pressing:bg-row-hover",
          touch && !actionsOpen && onReply && "touch-pan-y touch-pinch-zoom",
          !!gesture.distance && "translate-x-(--reply-offset)",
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
    </div>
  );
}
