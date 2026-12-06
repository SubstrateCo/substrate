import type { ReactNode } from "react";

import { CountBadge } from "@/components/feedback/badges/count-badge";
import { emphasisVariants } from "@/components/layout/emphasis";
import { enterMotion } from "@/components/motion/motion";
import { ActorAvatarStack } from "@/components/people/actor-avatar-stack";
import { Timestamp } from "@/components/time/timestamp";
import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import type { ActorIdentity } from "@/lib/actors/identity";
import { cn } from "cn";
import { ChevronDown } from "lucide-react";

export type MessageRunAuthor = { key: string; actor: ActorIdentity };

// The avatars leave and return with the rows: the same length and curve as `Collapsible`.
const withRows = "duration-200 ease-out motion-reduce:transition-none";

/**
 * A row standing in for adjacent folded messages, such as deleted messages or settled threads.
 * Closed, the authors' avatars overflow the avatar column. Opening fades them up while the
 * column narrows, so the title lines up with the rows that slide open below it.
 */
export function MessageRun({
  title,
  description,
  authors,
  createdAt,
  unread = 0,
  open,
  onOpenChange,
  children,
}: {
  title: string;
  description: string;
  authors: readonly MessageRunAuthor[];
  /** When the run's first message was sent. */
  createdAt: string | Date;
  /** New thread replies inside the run, so folding never hides them. */
  unread?: number;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The run's rows, shown while open. */
  children: ReactNode;
}) {
  return (
    <Collapsible open={open} onOpenChange={onOpenChange} className="group/run">
      <article aria-label={title} className="flex w-full gap-3 px-4 pt-2 pb-0.5">
        <div className="mt-0.5 min-w-9 shrink-0">
          <div
            className={cn(
              // oxlint-disable-next-line shadcn/no-arbitrary-values -- A 1fr to 0fr column is the only CSS that animates an auto width, so the avatars and the rows move together.
              "grid grid-cols-[1fr] transition-[grid-template-columns] group-data-[state=open]/run:grid-cols-[0fr]",
              withRows,
            )}
          >
            <div
              className={cn(
                "-m-0.5 min-w-0 overflow-hidden p-0.5 transition group-data-[state=open]/run:-translate-y-2 group-data-[state=open]/run:opacity-0",
                withRows,
              )}
            >
              <ActorAvatarStack actors={authors} size="md" />
            </div>
          </div>
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
            <span className={cn("text-sm", emphasisVariants({ reason: "author" }))}>{title}</span>
            <Timestamp value={createdAt} format="time" className="text-xs text-muted-foreground" />
          </div>
          <div className="flex min-w-0 items-center gap-2">
            <span className="min-w-0 truncate pr-0.5 text-sm text-muted-foreground italic">
              {description}
            </span>
            {unread > 0 && (
              <CountBadge aria-label={`${unread} new ${unread === 1 ? "reply" : "replies"}`}>
                {`${unread} new`}
              </CountBadge>
            )}
            <CollapsibleTrigger asChild>
              <Button
                type="button"
                variant="disclosure"
                size="xs"
                aria-label={`${open ? "Hide" : "Show"} ${title}`}
              >
                {open ? "Hide" : "Show"}
                <ChevronDown
                  aria-hidden="true"
                  className={cn(
                    "transition-transform group-data-[state=open]/run:rotate-180",
                    withRows,
                  )}
                />
              </Button>
            </CollapsibleTrigger>
          </div>
        </div>
      </article>
      <CollapsibleContent>
        {/* Keep the first row's -top-5 toolbar inside the collapse clipping boundary. */}
        <div className={cn("pt-5", enterMotion.rise)}>{children}</div>
      </CollapsibleContent>
    </Collapsible>
  );
}
