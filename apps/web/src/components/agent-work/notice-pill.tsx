import { Link } from "@tanstack/react-router";

import type { ComposerNoticeLine } from "./composer-notice";
import { WorkIndicator } from "./work-indicator";
import { toneText } from "@/components/feedback/tag-styles";
import { enterMotion } from "@/components/motion/motion";
import { ActorAvatar } from "@/components/people/actor-avatar";
import { Button } from "@/components/ui/button";
import { cn } from "cn";

function showWork(from: HTMLElement, id: string, attention = false) {
  const selector = attention
    ? `[data-attention-target="${CSS.escape(id)}"]`
    : `[data-turn-status="${CSS.escape(id)}"]`;
  let pane: HTMLElement | null = from;
  while (pane && !pane.querySelector('[role="log"]')) pane = pane.parentElement;
  const target = pane?.querySelector(selector) ?? document.querySelector(selector);
  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  target?.scrollIntoView({ block: "center", behavior: reduced ? "auto" : "smooth" });
  return !!target;
}

export function NoticePill({ line }: { line: ComposerNoticeLine }) {
  const { turnId } = line;
  return (
    <div
      data-motion-key={line.key}
      className={cn(
        "pointer-events-auto flex h-8 max-w-full min-w-0 items-center gap-1.5 rounded-lg border bg-surface pr-1 pl-2 text-xs text-muted-foreground shadow-floating",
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
      <span className="shrink-0 font-medium text-foreground">{line.agentName}</span>
      {line.status ?? (
        <span className={cn("min-w-0 truncate pr-2 tabular-nums", toneText[line.tone])}>
          {line.label}
        </span>
      )}
      {line.link && (
        <Link
          {...line.link.link}
          className="shrink-0 pr-2 font-medium text-primary hover:underline"
          aria-label={line.link.label === "Show" ? `Show ${line.agentName}’s work` : undefined}
          onClick={(event) => {
            if (line.attentionId && showWork(event.currentTarget, line.attentionId, true))
              event.preventDefault();
          }}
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
