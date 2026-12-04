import { Link } from "@tanstack/react-router";

import type { ComposerNoticeLine } from "./composer-notice";
import { WorkIndicator } from "../work-indicator";
import { toneText } from "@/components/feedback/badges/tag-styles";
import { enterMotion } from "@/components/motion/motion";
import { ActorAvatar } from "@/components/people/actor-avatar";
import { Button } from "@/components/ui/button";
import { cn } from "cn";

function showWork(from: HTMLElement, id: string) {
  const selector = `[data-turn-status="${CSS.escape(id)}"]`;
  let pane: HTMLElement | null = from;
  while (pane && !pane.querySelector('[role="log"]')) pane = pane.parentElement;
  const target = pane?.querySelector(selector) ?? document.querySelector(selector);
  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  target?.scrollIntoView({ block: "center", behavior: reduced ? "auto" : "smooth" });
  return !!target;
}

export function NoticePill({
  line,
  onReview,
}: {
  line: ComposerNoticeLine;
  onReview?: (line: ComposerNoticeLine) => void;
}) {
  const { turnId } = line;
  return (
    <div
      data-motion-key={line.key}
      className={cn(
        "flex min-h-11 max-w-full min-w-0 items-center gap-2 border-b py-2 text-xs text-muted-foreground md:h-8 md:min-h-0 md:gap-1.5 md:rounded-lg md:border md:bg-surface md:py-0 md:pr-1 md:pl-2",
        enterMotion.rise,
      )}
    >
      <span className="relative inline-flex shrink-0">
        <ActorAvatar
          actor={{ kind: "agent", name: line.agentName, avatar: line.avatar }}
          size="xs"
          mood={line.mood ?? undefined}
        />
        <WorkIndicator tone={line.tone} />
      </span>
      <div className="flex min-w-0 flex-1 flex-col gap-0.5 md:flex-initial md:flex-row md:items-center md:gap-1.5">
        <span className="truncate font-medium text-foreground md:shrink-0">{line.agentName}</span>
        {line.status ?? (
          <span className={cn("min-w-0 truncate tabular-nums md:pr-2", toneText[line.tone])}>
            {line.label}
          </span>
        )}
      </div>
      {line.attentionIds && onReview && (
        <Button
          type="button"
          size="xs"
          variant="ghost"
          aria-label={`Review ${line.agentName}’s decisions`}
          onClick={() => onReview(line)}
        >
          Review
        </Button>
      )}
      {line.link && (
        <Link
          {...line.link.link}
          className="flex min-h-11 shrink-0 items-center px-2 font-medium text-primary hover:underline md:min-h-0 md:py-1 md:pr-2 md:pl-0"
        >
          {line.link.label}
        </Link>
      )}
      {turnId && (
        <Button
          type="button"
          size="xs"
          variant="ghost"
          aria-label={`Show ${line.agentName}’s work`}
          onClick={(event) => showWork(event.currentTarget, turnId)}
        >
          Show
        </Button>
      )}
    </div>
  );
}
