import type { AgentPresenceView } from "@substrate/contracts/agent-work";
import { presenceStatus } from "@substrate/contracts/agent-work/presentation/conversation/presence";
import type { WorkMood, WorkTone } from "@substrate/contracts/agent-work/presentation/status";
import type { AgentAvatarCode } from "@substrate/contracts/agents";

import type { ReactNode } from "react";

import { WorkIndicator } from "../work-ui";
import { AgentAvatarView } from "@/components/agents/agent-avatar";
import { ActionTooltip } from "@/components/feedback/actions/action-tooltip";
import { Tag } from "@/components/feedback/badges/tag";
import { toneText } from "@/components/feedback/badges/tag-styles";
import { emphasisVariants } from "@/components/layout/emphasis";
import { MessageRowLayout } from "@/components/messaging/messages/message-row-layout";
import { cn } from "cn";
import { LockKeyhole } from "lucide-react";

/** Another person's agent working on a reply: read-only, the same for every reader. */
export function PresenceReply({ presence }: { presence: AgentPresenceView }) {
  const { tone, mood, label } = presenceStatus(presence);
  return (
    <PendingReply
      shared
      name={presence.agent.name}
      avatar={presence.agent.avatar}
      mood={mood}
      tone={tone}
      status={
        <span role="status" className={cn("truncate px-1 text-xs tabular-nums", toneText[tone])}>
          {label}
        </span>
      }
    />
  );
}

export function PendingReply({
  name,
  avatar,
  mood,
  tone,
  status,
  line,
  shared,
  children,
}: {
  name: string;
  avatar: AgentAvatarCode | null;
  mood: WorkMood | null;
  tone: WorkTone;
  status: ReactNode;
  line?: ReactNode;
  /** Every reader of the conversation sees it, so it carries no "Only visible to you" lock. */
  shared?: boolean;
  children?: ReactNode;
}) {
  return (
    <section aria-label={`${name} reply`}>
      <MessageRowLayout
        author={{
          avatar: (
            <span className="relative mt-0.5 block h-fit">
              <AgentAvatarView avatar={avatar} size="lg" mood={mood ?? undefined} />
              <WorkIndicator tone={tone} />
            </span>
          ),
          byline: (
            <>
              <span className={cn("text-sm wrap-anywhere", emphasisVariants({ reason: "author" }))}>
                {name}
              </span>
              <Tag>Agent</Tag>
              {!shared && (
                <ActionTooltip label="Only visible to you">
                  <span
                    tabIndex={0}
                    aria-label="Only visible to you"
                    className="self-center text-muted-foreground"
                  >
                    <LockKeyhole aria-hidden="true" className="size-3" />
                  </span>
                </ActionTooltip>
              )}
              <span className="flex min-w-max flex-1 self-center">{status}</span>
            </>
          ),
        }}
      >
        {line && <p className="text-sm leading-6 text-muted-foreground">{line}</p>}
        {children}
      </MessageRowLayout>
    </section>
  );
}
