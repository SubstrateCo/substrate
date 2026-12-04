import { useRef, useState } from "react";

import type { ComposerNoticeLine } from "./composer-notice";
import { NoticePill } from "./notice-pill";
import { ActorAvatar } from "@/components/people/actor-avatar";
import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { useMediaQuery } from "@/hooks/use-media-query";
import { ChevronDown, ChevronUp } from "lucide-react";

export function ComposerAttentionStack({
  lines,
  onReview,
  reviewing,
}: {
  lines: ComposerNoticeLine[];
  onReview: (line: ComposerNoticeLine) => void;
  reviewing: boolean;
}) {
  const [expanded, setExpanded] = useState(false);
  const [pinned, setPinned] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const desktop = useMediaQuery("(min-width: 768px)");
  if (!lines.length) return null;
  if (lines.length === 1) return <NoticePill line={lines[0]!} onReview={onReview} />;
  return (
    <Collapsible
      open={expanded || reviewing}
      onOpenChange={() => {
        setPinned(!pinned);
        setExpanded(!pinned);
      }}
      className="max-w-full"
      onPointerEnter={(event) => {
        if (event.pointerType === "mouse") setExpanded(true);
      }}
      onPointerLeave={(event) => {
        if (!pinned && !event.currentTarget.contains(document.activeElement)) setExpanded(false);
      }}
      onFocusCapture={(event) => {
        if (event.target.matches(":focus-visible")) setExpanded(true);
      }}
      onBlur={(event) => {
        if (
          !event.currentTarget.contains(event.relatedTarget) &&
          !event.currentTarget.matches(":hover")
        ) {
          setPinned(false);
          setExpanded(false);
        }
      }}
      onKeyDown={(event) => {
        if (event.key !== "Escape") return;
        event.preventDefault();
        event.stopPropagation();
        trigger.current?.focus();
        setPinned(false);
        setExpanded(false);
      }}
    >
      <CollapsibleContent>
        <div
          role="group"
          aria-label="Agents needing you"
          className="flex max-h-48 flex-col gap-2 overflow-y-auto pb-2 md:max-h-72 md:items-start md:gap-1"
        >
          {lines.map((line) => (
            <NoticePill key={line.key} line={line} onReview={onReview} />
          ))}
        </div>
      </CollapsibleContent>
      <div className="max-w-full md:w-fit">
        <CollapsibleTrigger asChild>
          <Button
            ref={trigger}
            type="button"
            variant="outline"
            size={desktop ? "sm" : "selection"}
            className="w-full justify-between md:w-auto"
          >
            <span className="flex shrink-0 -space-x-1">
              {lines.slice(0, 3).map((line) => (
                <ActorAvatar
                  key={line.key}
                  actor={{ kind: "agent", name: line.agentName, avatar: line.avatar }}
                  size="xs"
                />
              ))}
            </span>
            <span className="truncate">{lines.length} agents need you</span>
            {expanded || reviewing ? (
              <ChevronDown aria-hidden="true" />
            ) : (
              <ChevronUp aria-hidden="true" />
            )}
          </Button>
        </CollapsibleTrigger>
      </div>
    </Collapsible>
  );
}
