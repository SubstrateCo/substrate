import type { AgentAvatarCode } from "@substrate/contracts/agents";

import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";

import { useRef, useState, type ReactNode } from "react";

import { AttentionEntryBody } from "../attention/attention-entry-body";
import { WorkIndicator } from "../work-ui";
import { ActionTooltip } from "@/components/feedback/actions/action-tooltip";
import { toneText } from "@/components/feedback/badges/tag-styles";
import { ContentNotice } from "@/components/feedback/content-notice";
import { enterMotion } from "@/components/motion/motion";
import { useListMotion } from "@/components/motion/use-list-motion";
import { ActorAvatar } from "@/components/people/actor-avatar";
import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Heading } from "@/components/ui/heading";
import { Popover, PopoverAnchor, PopoverContent } from "@/components/ui/popover";
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { useMediaQuery } from "@/hooks/use-media-query";
import { attentionAgent, attentionEntries } from "@/lib/agent-work/attention/inbox";
import type { WorkMood, WorkTone } from "@/lib/agent-work/status";
import { agentLink, messageLink, type RecordLink } from "@/lib/navigation/record-links";
import { useNeedsYouAgents } from "@/queries/agent-work/needs-you";
import { agentStatusOptions, needsYouOptions } from "@/queries/agent-work/server";
import { useRealtimeLive } from "@/queries/realtime/health";
import { cn } from "cn";
import {
  ArrowLeft,
  ArrowRight,
  ArrowUpRight,
  Check,
  ChevronDown,
  ChevronUp,
  X,
} from "lucide-react";

export type ComposerNoticeLine = {
  key: string;
  agentName: string;
  avatar: AgentAvatarCode | null;
  tone: WorkTone;
  mood?: WorkMood | null;
  label: ReactNode;
  status?: ReactNode;
  turnId?: string;
  attentionIds?: string[];
  link?: { link: RecordLink; label: string };
};

function showWork(from: HTMLElement, id: string) {
  const selector = `[data-turn-status="${CSS.escape(id)}"]`;
  let pane: HTMLElement | null = from;
  while (pane && !pane.querySelector('[role="log"]')) pane = pane.parentElement;
  const target = pane?.querySelector(selector) ?? document.querySelector(selector);
  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  target?.scrollIntoView({ block: "center", behavior: reduced ? "auto" : "smooth" });
  return !!target;
}

function NoticePill({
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

function ComposerAttentionStack({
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

function ComposerAttentionPanel({
  selection,
  open,
  onClose,
  onRestoreFocus,
  children,
}: {
  selection: ComposerNoticeLine | null;
  open: boolean;
  onClose: () => void;
  onRestoreFocus: () => void;
  children: ReactNode;
}) {
  const desktop = useMediaQuery("(min-width: 768px)");
  const { userId, organizationId } = useWorkspaceScope();
  const query = useQuery(needsYouOptions(userId, organizationId));
  const realtimeLive = useRealtimeLive(organizationId);
  const agents = useNeedsYouAgents(
    query.data,
    useQuery(agentStatusOptions(userId, organizationId, realtimeLive)),
  );
  const [cursor, setCursor] = useState<{ selection: ComposerNoticeLine | null; id: string }>();
  const selectedId = cursor?.selection === selection ? cursor.id : undefined;
  const setSelectedId = (id: string) => setCursor({ selection, id });
  const bodyRef = useRef<HTMLDivElement>(null);
  const entries = attentionEntries(query.data, agents).filter((entry) =>
    selection?.attentionIds?.includes(entry.id),
  );
  const selected = entries.find((entry) => entry.id === selectedId) ?? entries.at(0);
  const index = selected ? entries.indexOf(selected) : 0;
  const place = selected?.kind === "request" ? selected.request.place : undefined;
  const payload = selected?.kind === "request" ? selected.request.payload : undefined;
  const singleQuestion = payload?.type === "questions" && payload.questions.length === 1;
  const title = (
    <div className="flex min-w-0 items-center gap-2">
      {selection && (
        <ActorAvatar
          actor={{ kind: "agent", name: selection.agentName, avatar: selection.avatar }}
          size="xs"
        />
      )}
      <span className="truncate font-medium">{selection?.agentName}</span>
      <span className="text-xs text-muted-foreground">Needs you</span>
    </div>
  );
  let body: ReactNode;
  if (query.isError)
    body = (
      <div className="flex min-h-full items-center justify-center">
        <ContentNotice
          variant="compact"
          title="We couldn’t refresh your decisions"
          description="Try again before responding."
          action={
            <Button variant="outline" size="sm" onClick={() => void query.refetch()}>
              Try again
            </Button>
          }
        />
      </div>
    );
  else if (selected)
    body = (
      <div className="grid min-w-0 gap-4">
        <div className="grid gap-2">
          {!singleQuestion && (
            <Heading level={2} variant="title" className="wrap-anywhere">
              {selected.subject}
            </Heading>
          )}
          {place?.access === "visible" && (
            <Link
              {...messageLink(
                organizationId,
                place.conversationId,
                place.anchorMessageId ?? undefined,
              )}
              className="flex w-fit items-center gap-2 text-xs text-primary hover:underline"
              onClick={onClose}
            >
              In {place.conversationName}
              <ArrowRight aria-hidden="true" className="size-3.5" />
            </Link>
          )}
        </div>
        <AttentionEntryBody key={selected.id} entry={selected} />
        {selected.kind === "agent" && (
          <Button asChild variant="outline" size="sm">
            <Link
              {...agentLink(organizationId, attentionAgent(selected).id, { view: "work" })}
              onClick={onClose}
            >
              Open agent’s work <ArrowRight aria-hidden="true" />
            </Link>
          </Button>
        )}
      </div>
    );
  else
    body = (
      <div className="flex min-h-full items-center justify-center">
        <ContentNotice
          variant="compact"
          icon={Check}
          title="Nothing left to review"
          description="These decisions have been resolved or are no longer available."
          action={
            <Button type="button" size="sm" onClick={onClose}>
              Done
            </Button>
          }
        />
      </div>
    );
  const content = (
    <>
      <header className="flex shrink-0 items-center justify-between gap-2 border-b px-4 py-3">
        {desktop ? title : <SheetTitle asChild>{title}</SheetTitle>}
        <ActionTooltip label="Close decision">
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label="Close decision"
            onClick={onClose}
          >
            <X aria-hidden="true" />
          </Button>
        </ActionTooltip>
      </header>
      <div
        ref={bodyRef}
        tabIndex={-1}
        className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-4 outline-none"
      >
        {body}
      </div>
      <footer className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t px-4 py-3">
        <Button asChild variant="ghost" size="sm">
          <Link
            {...agentLink(organizationId, undefined, { attentionId: selected?.id })}
            onClick={onClose}
          >
            Open in Needs you <ArrowUpRight aria-hidden="true" />
          </Link>
        </Button>
        {entries.length > 1 && (
          <div className="flex items-center gap-2" aria-label="Decisions">
            <Button
              type="button"
              variant="ghost"
              size="xs"
              disabled={index === 0}
              onClick={() => setSelectedId(entries[index - 1]!.id)}
            >
              <ArrowLeft aria-hidden="true" /> Previous
            </Button>
            <span className="text-xs text-muted-foreground tabular-nums">
              {index + 1} of {entries.length}
            </span>
            <Button
              type="button"
              variant="ghost"
              size="xs"
              disabled={index === entries.length - 1}
              onClick={() => setSelectedId(entries[index + 1]!.id)}
            >
              Next <ArrowRight aria-hidden="true" />
            </Button>
          </div>
        )}
      </footer>
    </>
  );
  const restoreFocus = (event: Event) => {
    event.preventDefault();
    onRestoreFocus();
  };
  const onOpenChange = (next: boolean) => {
    if (!next) onClose();
  };
  const focusBody = (event: Event) => {
    event.preventDefault();
    bodyRef.current?.focus();
  };
  if (!desktop)
    return (
      <Sheet open={open} onOpenChange={onOpenChange}>
        {children}
        <SheetContent
          side="bottom"
          showCloseButton={false}
          className="max-h-160"
          aria-label="Agent decision"
          aria-labelledby={undefined}
          aria-describedby={undefined}
          onOpenAutoFocus={focusBody}
          onCloseAutoFocus={restoreFocus}
        >
          {content}
        </SheetContent>
      </Sheet>
    );
  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <PopoverAnchor asChild>{children}</PopoverAnchor>
      <PopoverContent
        variant="reference"
        side="top"
        align="start"
        alignOffset={16}
        sideOffset={8}
        collisionPadding={12}
        className="max-h-(--radix-popover-content-available-height) w-120"
        aria-label="Agent decision"
        onOpenAutoFocus={focusBody}
        onCloseAutoFocus={restoreFocus}
      >
        {content}
      </PopoverContent>
    </Popover>
  );
}

export function ComposerNotice({
  lines,
  attention,
}: {
  lines: ComposerNoticeLine[];
  attention: ComposerNoticeLine[];
}) {
  const stack = useListMotion<HTMLDivElement>("bottom", "drop");
  const [selection, setSelection] = useState<ComposerNoticeLine | null>(null);
  const [panelOpen, setPanelOpen] = useState(false);
  const review = (line: ComposerNoticeLine) => {
    setSelection({ ...line });
    setPanelOpen(true);
  };
  const notice = useRef<HTMLDivElement>(null);
  const restoreFocus = () => {
    let pane = notice.current?.parentElement;
    while (pane && !pane.querySelector('[role="log"]')) pane = pane.parentElement;
    pane?.querySelector<HTMLElement>('[role="textbox"], textarea')?.focus();
  };
  const hasNotices = lines.length > 0 || attention.length > 0;
  return (
    <ComposerAttentionPanel
      selection={selection}
      open={panelOpen}
      onClose={() => setPanelOpen(false)}
      onRestoreFocus={restoreFocus}
    >
      <div
        ref={notice}
        role="status"
        aria-label="Agent status"
        data-slot={hasNotices ? "agent-notice" : undefined}
        className="peer/agent-notice flex shrink-0 items-end gap-2 px-4"
      >
        {hasNotices && (
          <div className="min-w-0 flex-1">
            <div
              ref={stack}
              className="flex max-h-60 flex-col gap-2 overflow-y-auto pb-1 md:max-h-80 md:items-start md:gap-1"
            >
              <ComposerAttentionStack lines={attention} onReview={review} reviewing={panelOpen} />
              {lines.map((line) => (
                <NoticePill key={line.key} line={line} />
              ))}
            </div>
          </div>
        )}
      </div>
    </ComposerAttentionPanel>
  );
}
