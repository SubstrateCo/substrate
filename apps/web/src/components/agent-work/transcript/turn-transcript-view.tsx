import { useRef, type ReactNode } from "react";

import { TechnicalDetails } from "../attention/technical-details";
import { TurnTimelineLoading } from "./turn-timeline";
import { ContentNotice } from "@/components/feedback/content-notice";
import { IconAction } from "@/components/feedback/actions/icon-action";
import { PaneState } from "@/components/feedback/states/pane-state";
import { PendingButton } from "@/components/feedback/actions/pending-button";
import { SkeletonText } from "@/components/feedback/states/skeleton-text";
import { toneText } from "@/components/feedback/badges/tag-styles";
import { PageHeader } from "@/components/layout/page-header";
import { PageAside } from "@/components/layout/page-layout";
import { Timestamp } from "@/components/time/timestamp";
import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { useFocusWhenCovered } from "@/hooks/use-focus-when-covered";
import type { WorkTone } from "@/lib/agent-work/status";
import type { TranscriptBodyState } from "@/lib/agent-work/transcript/transcript";
import { cn } from "cn";
import { Bot, ChevronRight, Laptop, Square, X } from "lucide-react";

function Detail({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex min-w-0 gap-4">
      <dt className="w-16 shrink-0 text-muted-foreground">{label}</dt>
      <dd className="flex min-w-0 flex-1 flex-wrap gap-x-2 wrap-anywhere">{children}</dd>
    </div>
  );
}

function TranscriptDetails({
  startedAt,
  session,
  wakeReason,
  sources,
  outputs,
  usage,
  diagnostic,
}: {
  startedAt?: string;
  session?: string;
  wakeReason?: string;
  sources?: ReactNode;
  outputs?: ReactNode;
  usage?: string;
  diagnostic?: string;
}) {
  return (
    <div className="border-b px-5 py-3">
      <Collapsible className="group/run" defaultOpen={!!diagnostic}>
        <CollapsibleTrigger asChild>
          <Button type="button" variant="disclosure" size="xs" className="-ml-2">
            <ChevronRight
              aria-hidden="true"
              className="transition-transform duration-150 ease-out group-data-[state=open]/run:rotate-90 motion-reduce:transition-none"
            />
            Run details
          </Button>
        </CollapsibleTrigger>
        <CollapsibleContent>
          <dl className="grid gap-1.5 pt-2 text-xs">
            {startedAt && (
              <Detail label="Started">
                <Timestamp value={startedAt} format="datetime" />
              </Detail>
            )}
            {session && <Detail label="Session">{session}</Detail>}
            {wakeReason && <Detail label="Why">{wakeReason}</Detail>}
            {sources && <Detail label="From">{sources}</Detail>}
            {outputs && <Detail label="Output">{outputs}</Detail>}
            <Detail label="Usage">{usage ?? "Unavailable"}</Detail>
            {diagnostic && (
              <Detail label="Error">
                <TechnicalDetails>{diagnostic}</TechnicalDetails>
              </Detail>
            )}
          </dl>
        </CollapsibleContent>
      </Collapsible>
    </div>
  );
}

function TranscriptDetailsLoading() {
  return (
    <dl className="grid gap-1.5 border-b px-5 py-3 text-xs">
      <Detail label="Started">
        <SkeletonText width="8rem" />
      </Detail>
      <Detail label="Usage">
        <SkeletonText width="6rem" />
      </Detail>
    </dl>
  );
}

function TranscriptContent({ details, children }: { details: ReactNode; children: ReactNode }) {
  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      {details}
      {children}
    </div>
  );
}

function TranscriptBody({
  body,
  onRetry,
  details,
  timeline,
}: {
  body: TranscriptBodyState;
  onRetry: () => void;
  details: ReactNode;
  timeline: ReactNode;
}) {
  switch (body.kind) {
    case "unavailable":
      return <PaneState label={body.reason} />;
    case "timeline":
      return <TranscriptContent details={details}>{timeline}</TranscriptContent>;
    case "elsewhere":
      return (
        <TranscriptContent details={details}>
          <div className="px-5 py-4">
            <ContentNotice
              variant="compact"
              icon={Laptop}
              title="The transcript is on another desktop"
              description={body.notice}
            />
          </div>
        </TranscriptContent>
      );
    case "loading":
      return (
        <div
          role="status"
          aria-label="Loading transcript"
          className="min-h-0 flex-1 overflow-y-auto"
        >
          <div aria-hidden="true">
            <TranscriptDetailsLoading />
            <TurnTimelineLoading />
          </div>
        </div>
      );
    case "error":
      return <PaneState label="Transcript unavailable" error={body.error} onRetry={onRetry} />;
  }
}
export function TurnTranscriptView({
  name,
  tone,
  label,
  startedAt,
  session,
  wakeReason,
  usage,
  diagnostic,
  sources,
  outputs,
  body,
  timeline,
  onRetry,
  onClose,
  onStop,
  stopping,
}: {
  name: string;
  tone?: WorkTone;
  label?: string;
  startedAt?: string;
  session?: string;
  wakeReason?: string;
  usage?: string;
  diagnostic?: string;
  sources?: ReactNode;
  outputs?: ReactNode;
  body: TranscriptBodyState;
  timeline?: ReactNode;
  onRetry: () => void;
  onClose: () => void;
  onStop?: () => void;
  stopping: boolean;
}) {
  const close = useRef<HTMLButtonElement>(null);
  useFocusWhenCovered(close);
  return (
    <PageAside aria-label="Agent transcript">
      <PageHeader
        variant="pane"
        icon={<Bot aria-hidden="true" />}
        title={`${name} · transcript`}
        actions={
          <>
            {label && (
              <span
                className={cn(
                  "mr-1.5 max-w-20 truncate text-xs text-muted-foreground tabular-nums sm:max-w-32",
                  tone && toneText[tone],
                )}
              >
                {label}
              </span>
            )}
            {onStop && (
              <PendingButton
                type="button"
                size="sm"
                variant="destructive-ghost"
                pending={stopping}
                onClick={onStop}
              >
                <Square aria-hidden="true" />
                Stop
              </PendingButton>
            )}
            <IconAction label="Close transcript" ref={close} type="button" onClick={onClose}>
              <X />
            </IconAction>
          </>
        }
      />
      <TranscriptBody
        body={body}
        onRetry={onRetry}
        details={
          <TranscriptDetails
            startedAt={startedAt}
            session={session}
            wakeReason={wakeReason}
            sources={sources}
            outputs={outputs}
            usage={usage}
            diagnostic={diagnostic}
          />
        }
        timeline={timeline}
      />
    </PageAside>
  );
}
