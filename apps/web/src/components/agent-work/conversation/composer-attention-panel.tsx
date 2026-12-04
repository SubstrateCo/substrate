import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";

import { useRef, useState, type ReactNode } from "react";

import { AttentionEntryBody } from "../attention/attention-entry-body";
import type { ComposerNoticeLine } from "./composer-notice";
import { ActionTooltip } from "@/components/feedback/actions/action-tooltip";
import { ContentNotice } from "@/components/feedback/content-notice";
import { ActorAvatar } from "@/components/people/actor-avatar";
import { Button } from "@/components/ui/button";
import { Heading } from "@/components/ui/heading";
import { Popover, PopoverAnchor, PopoverContent } from "@/components/ui/popover";
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { useMediaQuery } from "@/hooks/use-media-query";
import { attentionAgent, attentionEntries } from "@/lib/agent-work/attention/inbox";
import { agentLink, messageLink } from "@/lib/navigation/record-links";
import { needsYouOptions } from "@/queries/agent-work/server";
import { ArrowLeft, ArrowRight, ArrowUpRight, Check, X } from "lucide-react";

export function ComposerAttentionPanel({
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
  const [cursor, setCursor] = useState<{ selection: ComposerNoticeLine | null; id: string }>();
  const selectedId = cursor?.selection === selection ? cursor.id : undefined;
  const setSelectedId = (id: string) => setCursor({ selection, id });
  const bodyRef = useRef<HTMLDivElement>(null);
  const entries = attentionEntries(query.data).filter((entry) =>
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
