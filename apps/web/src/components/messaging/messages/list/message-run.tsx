import { memo, type ReactNode } from "react";

import { messageAuthor, messageAuthorName } from "../message-author";
import type { TimelineEntry } from "./message-grouping";
import type { Message } from "@/api/messaging/requests";
import { CountBadge } from "@/components/feedback/badges/count-badge";
import { enterMotion } from "@/components/motion/motion";
import { ActorAvatarStack } from "@/components/people/actor-avatar-stack";
import { Timestamp } from "@/components/time/timestamp";
import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { cn } from "cn";
import { ChevronDown } from "lucide-react";

const withRows = "duration-200 ease-out motion-reduce:transition-none";

function listNames(names: readonly string[]) {
  const [first, second, ...rest] = names;
  if (!second) return first;
  if (!rest.length) return `${first} and ${second}`;
  return `${first}, ${second}, and ${rest.length} ${rest.length === 1 ? "other" : "others"}`;
}

type Run = Exclude<TimelineEntry<Message>, { kind: "message" }>;

function runSummary(run: Run, unreadReplies?: ReadonlyMap<string, number>) {
  const { rows } = run;
  if (run.kind === "deleted-run")
    return {
      title: `${rows.length} deleted messages`,
      description: `Deleted by ${listNames(run.authors.map(messageAuthorName))}`,
      unread: 0,
    };
  const settlers = new Set<string>();
  let unread = 0;
  for (const { message } of rows) {
    if (message.settledByName) settlers.add(message.settledByName);
    unread += unreadReplies?.get(message.id) ?? 0;
  }
  return {
    title: `${rows.length} settled ${rows.length === 1 ? "thread" : "threads"}`,
    description: `Settled by ${listNames([...settlers])}`,
    unread,
  };
}

function sameRun(a: Run, b: Run) {
  if (a === b) return true;
  return (
    a.kind === b.kind &&
    a.id === b.id &&
    a.newDay === b.newDay &&
    a.rows.length === b.rows.length &&
    a.rows.every((row, index) => row.message === b.rows[index]?.message)
  );
}

export const MessageRun = memo(
  function MessageRun({
    run,
    unreadReplies,
    open,
    onToggle,
    children,
  }: {
    run: Run;
    unreadReplies?: ReadonlyMap<string, number>;
    open: boolean;
    onToggle: (id: string, open: boolean) => void;
    children: ReactNode;
  }) {
    const { title, description, unread } = runSummary(run, unreadReplies);
    const authors = run.authors.map((message) => ({
      key: message.id,
      actor: messageAuthor(message),
    }));

    return (
      <Collapsible open={open} onOpenChange={(next) => onToggle(run.id, next)} asChild>
        <div className="group/run">
          <article aria-label={title} className="flex w-full items-center gap-3 px-4 pt-2 pb-0.5">
            <div className="min-w-9 shrink-0">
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
            <div className="flex min-w-0 flex-1 items-baseline gap-2">
              <span className="min-w-0 truncate text-sm font-semibold">{title}</span>
              <Timestamp
                value={run.rows[0]!.message.createdAt}
                format="time"
                className="shrink-0 text-xs text-muted-foreground max-md:hidden"
              />
              <span className="min-w-0 truncate pr-0.5 text-sm text-muted-foreground italic max-md:hidden">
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
          </article>
          <CollapsibleContent>
            <div className={cn("pt-5", enterMotion.rise)}>{children}</div>
          </CollapsibleContent>
        </div>
      </Collapsible>
    );
  },
  (prev, next) =>
    sameRun(prev.run, next.run) &&
    prev.unreadReplies === next.unreadReplies &&
    prev.open === next.open &&
    prev.onToggle === next.onToggle &&
    (!next.open || prev.children === next.children),
);
