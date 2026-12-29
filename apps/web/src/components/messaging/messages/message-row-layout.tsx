import type { ReactNode } from "react";

import { useMessageTouch } from "./use-message-touch";
import { IconAction } from "@/components/feedback/actions/icon-action";
import { enterMotion } from "@/components/motion/motion";
import { cn } from "cn";
import { Ellipsis } from "lucide-react";

type MessageRowAuthor = { avatar: ReactNode; byline: ReactNode } | { continued: string };

export function MessageRowLayout({
  author,
  children,
  toolbar,
  onOpenActions,
  actionsOpen = false,
  highlighted = false,
  arriving = false,
}: {
  author: MessageRowAuthor;
  children: ReactNode;
  toolbar?: ReactNode;
  onOpenActions?: () => void;
  actionsOpen?: boolean;
  highlighted?: boolean;
  arriving?: boolean;
}) {
  const continued = "continued" in author;
  const gesture = useMessageTouch({
    onLongPress: actionsOpen ? undefined : onOpenActions,
  });
  return (
    <article
      {...gesture.handlers}
      data-actions-open={actionsOpen || undefined}
      aria-label={continued ? author.continued : undefined}
      className={cn(
        "group/message relative flex w-full gap-3 px-4 hover:bg-row-hover has-data-[state=open]:bg-row-hover",
        "data-actions-open:bg-row-selected data-pressing:bg-row-hover",
        continued ? "py-0.5" : "pt-4 pb-0.5",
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
      {onOpenActions && (
        <div className="absolute top-0 right-1 hidden pointer-coarse:block">
          <IconAction
            type="button"
            variant="ghost"
            size="icon-touch"
            focusOnly
            label="Open message actions"
            aria-haspopup="dialog"
            onClick={onOpenActions}
          >
            <Ellipsis aria-hidden="true" />
          </IconAction>
        </div>
      )}
    </article>
  );
}
