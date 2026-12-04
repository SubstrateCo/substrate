import type { AgentAvatarCode } from "@substrate/contracts/agents";

import type { ReactNode } from "react";

import { WorkIndicator } from "../work-indicator";
import { AgentAvatarView } from "@/components/agents/agent-avatar";
import { ActionTooltip } from "@/components/feedback/actions/action-tooltip";
import { Tag } from "@/components/feedback/badges/tag";
import { emphasisVariants } from "@/components/layout/emphasis";
import { MessageRowLayout } from "@/components/messaging/messages/message-row-layout";
import type { WorkMood, WorkTone } from "@/lib/agent-work/status";
import { cn } from "cn";
import { LockKeyhole } from "lucide-react";

export function PendingReply({
  name,
  avatar,
  mood,
  tone,
  status,
  line,
  children,
}: {
  name: string;
  avatar: AgentAvatarCode | null;
  mood: WorkMood | null;
  tone: WorkTone;
  status: ReactNode;
  line?: ReactNode;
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
              <ActionTooltip label="Only visible to you">
                <span
                  tabIndex={0}
                  aria-label="Only visible to you"
                  className="self-center text-muted-foreground"
                >
                  <LockKeyhole aria-hidden="true" className="size-3" />
                </span>
              </ActionTooltip>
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
