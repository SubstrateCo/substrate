import type { ReactNode } from "react";

import { messageAuthor } from "../message-author";
import type { TimelineEntry } from "./message-grouping";
import type { Message } from "@/api/messaging/requests";
import { CountBadge } from "@/components/feedback/badges/count-badge";
import { enterMotion } from "@/components/motion/motion";
import { ActorAvatarStack } from "@/components/people/actor-avatar-stack";
import { Timestamp } from "@/components/time/timestamp";
import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import type { ActorIdentity } from "@/lib/actors/identity";
import { cn } from "cn";
import { ChevronDown } from "lucide-react";

// The avatars leave and return with the rows: the same length and curve as `Collapsible`.
const withRows = "duration-200 ease-out motion-reduce:transition-none";

/** "Maya", "Maya and Sam", or "Maya, Sam, and 2 others". */
function listNames(names: readonly string[]) {
  const [first, second, ...rest] = names;
  if (!second) return first;
  if (rest.length === 0) return `${first} and ${second}`;
  return `${first}, ${second}, and ${rest.length} ${rest.length === 1 ? "other" : "others"}`;
}

function actorNames(authors: readonly { actor: ActorIdentity }[]) {
  return listNames(authors.map(({ actor }) => actor.name));
}

/**
 * A row standing in for adjacent folded messages, such as deleted messages or settled threads.
 * Closed, the authors' avatars overflow the avatar column. Opening fades them up while the
 * column narrows, so the title lines up with the rows that slide open below it.
 */
export function MessageRun({
  run,
  unreadReplies,
  open,
  onOpenChange,
  children,
}: {
  run: Exclude<TimelineEntry<Message>, { kind: "message" }>;
  unreadReplies?: ReadonlyMap<string, number>;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The run's rows, shown while open. */
  children: ReactNode;
}) {
  const { rows } = run;
  const authors = run.authors.map((message) => ({
    key: message.id,
    actor: messageAuthor(message),
  }));
  let title, description;
  let unread = 0;
  if (run.kind === "settled-run") {
    const settlers = new Set<string>();
    for (const { message } of rows) {
      if (message.settledByName) settlers.add(message.settledByName);
      unread += unreadReplies?.get(message.id) ?? 0;
    }
    title = `${rows.length} settled ${rows.length === 1 ? "thread" : "threads"}`;
    description = `Settled by ${listNames([...settlers])}`;
  } else {
    title = `${rows.length} deleted messages`;
    description = `Deleted by ${actorNames(authors)}`;
  }
  return (
    <Collapsible open={open} onOpenChange={onOpenChange} asChild>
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
            <span className="shrink-0 text-sm font-semibold">{title}</span>
            <Timestamp
              value={rows[0]!.message.createdAt}
              format="time"
              className="shrink-0 text-xs text-muted-foreground"
            />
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
        </article>
        <CollapsibleContent>
          {/* Keep the first row's -top-5 toolbar inside the collapse clipping boundary. */}
          <div className={cn("pt-5", enterMotion.rise)}>{children}</div>
        </CollapsibleContent>
      </div>
    </Collapsible>
  );
}
