import type { AgentAvatarCode } from "@substrate/contracts/agents";

import { ActionTooltip } from "@/components/feedback/actions/action-tooltip";
import { Tag, type TagTone } from "@/components/feedback/badges/tag";
import { SkeletonText } from "@/components/feedback/states/skeleton-text";
import { ActorAvatar } from "@/components/people/actor-avatar";
import { Button } from "@/components/ui/button";
import { CodeBlock, CodeBlockContent } from "@/components/ui/code-block";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Item, ItemContent } from "@/components/ui/item";
import { actorIdentity } from "@/lib/actors/identity";
import type { WorkStatus, WorkTone } from "@/lib/agent-work/status";
import { cn } from "cn";
import {
  Check,
  ChevronRight,
  CircleAlert,
  Hand,
  Minus,
  Square,
  type LucideIcon,
} from "lucide-react";

const indicatorTones = {
  working: "bg-primary",
  attention: "bg-warning",
};

const indicatorLabels = {
  working: "Agent is working",
  attention: "Agent needs you",
};

export function WorkIndicator({
  tone,
  label,
  compact = false,
}: {
  tone: WorkTone;
  label?: string;
  compact?: boolean;
}) {
  if (tone !== "working" && tone !== "attention") return null;
  const text = label ?? indicatorLabels[tone];
  return (
    <span
      role="img"
      aria-label={text}
      title={text}
      className={cn(
        "absolute rounded-full border",
        compact
          ? "-right-0.5 -bottom-0.5 size-2.5 border-sidebar"
          : // A third of the avatar it marks, which its `relative` wrapper sizes.
            "right-0 bottom-0 size-1/3 min-h-2 min-w-2 border-surface",
        indicatorTones[tone],
      )}
    />
  );
}

const statusTones: Record<WorkStatus["tone"], { tone: TagTone; icon?: LucideIcon }> = {
  working: { tone: "working" },
  done: { tone: "success", icon: Check },
  failed: { tone: "destructive", icon: CircleAlert },
  attention: { tone: "warning", icon: Hand },
  idle: { tone: "default", icon: Square },
  muted: { tone: "default", icon: Minus },
};

export function WorkStatusTag({ status }: { status: WorkStatus }) {
  const { tone, icon: Icon } = statusTones[status.tone];
  return (
    <Tag
      tone={tone}
      icon={Icon && <Icon aria-hidden="true" className="size-3 shrink-0" />}
      className="tabular-nums"
    >
      <span className="truncate">{status.label}</span>
    </Tag>
  );
}

export function WorkRowLoading() {
  return (
    <Item asChild size="xs">
      <li>
        <ItemContent>
          <p className="text-sm font-medium">
            <SkeletonText width="12rem" />
          </p>
          <p className="text-xs text-muted-foreground">
            <SkeletonText width="16rem" />
          </p>
        </ItemContent>
      </li>
    </Item>
  );
}

export function AttentionAgentAvatar({
  avatar,
  name,
}: {
  avatar: AgentAvatarCode | null;
  name: string;
}) {
  return (
    <ActionTooltip label={name}>
      <span role="img" aria-label={name} className="inline-flex shrink-0">
        <ActorAvatar actor={actorIdentity({ type: "agent", name, avatar })} size="sm" />
      </span>
    </ActionTooltip>
  );
}

export function TechnicalDetails({ children }: { children: string }) {
  return (
    <Collapsible asChild>
      <div className="group/details min-w-0">
        <span className="-ml-2 inline-flex">
          <CollapsibleTrigger asChild>
            <Button type="button" variant="disclosure" size="xs">
              <ChevronRight
                aria-hidden="true"
                className="transition-transform duration-150 ease-out group-data-[state=open]/details:rotate-90 motion-reduce:transition-none"
              />
              Technical details
            </Button>
          </CollapsibleTrigger>
        </span>
        <CollapsibleContent>
          <div className="mt-1.5">
            <CodeBlock size="sm" variant="muted">
              <CodeBlockContent wrap viewport="compact">
                {children}
              </CodeBlockContent>
            </CodeBlock>
          </div>
        </CollapsibleContent>
      </div>
    </Collapsible>
  );
}
