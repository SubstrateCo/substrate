import type { AgentAvatarCode } from "@substrate/contracts/agents";

import type { ReactNode } from "react";

import { ComposerAttentionStack } from "./composer-attention-stack";
import { NoticePill } from "./notice-pill";
import { ActionTooltip } from "@/components/feedback/action-tooltip";
import { useListMotion } from "@/components/motion/use-list-motion";
import { Button } from "@/components/ui/button";
import type { WorkMood, WorkTone } from "@/lib/agent-work/status";
import type { RecordLink } from "@/lib/navigation/record-links";
import { MessageSquarePlus } from "lucide-react";

export type ComposerNoticeLine = {
  key: string;
  agentName: string;
  avatar: AgentAvatarCode | null;
  tone: WorkTone;
  mood?: WorkMood | null;
  label: ReactNode;
  status?: ReactNode;
  turnId?: string;
  attentionId?: string;
  link?: { link: RecordLink; label: string };
};

export function ComposerNotice({
  lines,
  attention = [],
  onNewTopic,
  startingTopic,
}: {
  lines: ComposerNoticeLine[];
  attention?: ComposerNoticeLine[];
  onNewTopic?: () => void;
  startingTopic: boolean;
}) {
  const stack = useListMotion<HTMLDivElement>("bottom", "drop");
  if (!lines.length && !attention.length && !onNewTopic) return null;
  return (
    <div
      role="status"
      aria-label="Agent status"
      data-slot="agent-notice"
      className="peer/agent-notice flex shrink-0 items-end gap-2 px-4"
    >
      <div className="min-w-0 flex-1">
        <div
          ref={stack}
          className="flex max-h-60 flex-col gap-2 overflow-y-auto pb-1 md:max-h-80 md:items-start md:gap-1"
        >
          <ComposerAttentionStack lines={attention} />
          {lines.map((line) => (
            <NoticePill key={line.key} line={line} />
          ))}
        </div>
      </div>
      {onNewTopic && (
        <div className="shrink-0 pt-2">
          <ActionTooltip label="Starts a fresh session for this conversation">
            <Button
              type="button"
              size="xs"
              variant="ghost"
              disabled={startingTopic}
              onClick={onNewTopic}
            >
              <MessageSquarePlus aria-hidden="true" />
              New topic
            </Button>
          </ActionTooltip>
        </div>
      )}
    </div>
  );
}
