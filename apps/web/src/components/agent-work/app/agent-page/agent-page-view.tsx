import type { AgentAvatarCode } from "@substrate/contracts/agents";

import { Link } from "@tanstack/react-router";

import type { ReactNode } from "react";

import { WorkIndicator } from "../../work-indicator";
import { AgentAvatarView } from "@/components/agents/agent-avatar";
import { toneText } from "@/components/feedback/badges/tag-styles";
import { SegmentedControl } from "@/components/forms/segmented-control";
import { PageHeader } from "@/components/layout/page-header";
import { MobileBackButton } from "@/components/layout/page-layout/mobile-back-button";
import type { AgentView } from "@/lib/agent-work/agent-sections";
import type { AgentHeaderStatus } from "@/lib/agent-work/status";
import type { RecordLink } from "@/lib/navigation/record-links";
import { cn } from "cn";
import { CircleAlert, MonitorOff } from "lucide-react";

const viewOptions = [
  { value: "messages", label: "Messages" },
  { value: "work", label: "Work" },
  { value: "settings", label: "Settings" },
] as const satisfies readonly { value: AgentView | "settings"; label: string }[];

function HeaderStatusIcon({ status }: { status: AgentHeaderStatus }) {
  if (status.mood) return null;
  if (status.tone === "attention")
    return <CircleAlert aria-hidden="true" className="size-3.5 shrink-0 text-warning" />;
  return <MonitorOff aria-hidden="true" className="size-3.5 shrink-0" />;
}

function HeaderStatus({
  status,
  elsewhere,
}: {
  status: AgentHeaderStatus;
  elsewhere?: { link: RecordLink; label: string };
}) {
  return (
    <span className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
      <HeaderStatusIcon status={status} />
      <span className={cn("shrink-0", toneText[status.tone])}>{status.label}</span>
      {elsewhere && (
        <span className="flex min-w-0 gap-1">
          in
          <Link
            {...elsewhere.link}
            className="truncate font-medium text-foreground hover:underline"
          >
            {elsewhere.label}
          </Link>
        </span>
      )}
    </span>
  );
}

export function AgentPageView({
  name,
  avatar,
  status,
  elsewhere,
  view,
  onViewChange,
  settingsOpen,
  onOpenSettings,
  messages,
  work,
  settings,
}: {
  name: ReactNode;
  avatar: AgentAvatarCode;
  status?: AgentHeaderStatus | null;
  elsewhere?: { link: RecordLink; label: string };
  view: AgentView;
  onViewChange: (view: AgentView) => void;
  settingsOpen: boolean;
  onOpenSettings: () => void;
  messages: ReactNode;
  work: ReactNode;
  /** Shown instead of messages or work while settings are open. */
  settings: ReactNode;
}) {
  let body = <div className="flex min-h-0 min-w-0 flex-1 flex-col">{work}</div>;
  if (settingsOpen) body = <div className="flex min-h-0 min-w-0 flex-1 flex-col">{settings}</div>;
  else if (view === "messages")
    body = <div className="flex min-h-0 flex-1 flex-col">{messages}</div>;
  return (
    <section aria-label="Agent" className="flex min-h-0 min-w-0 flex-1 flex-col bg-surface">
      <PageHeader
        variant="pane"
        leading={<MobileBackButton label="Back to agents" />}
        className="max-md:h-auto max-md:flex-wrap"
        title={
          <span className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
            <span className="truncate">{name}</span>
            {status && <HeaderStatus status={status} elsewhere={elsewhere} />}
          </span>
        }
        icon={
          <span className="relative inline-flex shrink-0">
            <AgentAvatarView
              avatar={avatar}
              size="md"
              mood={status?.mood ?? undefined}
              ambient="lively"
              interactive
            />
            {status && <WorkIndicator tone={status.tone} />}
          </span>
        }
        actions={
          <SegmentedControl
            aria-label="Agent view"
            value={settingsOpen ? "settings" : view}
            options={viewOptions}
            onValueChange={(next) => (next === "settings" ? onOpenSettings() : onViewChange(next))}
          />
        }
      />
      {body}
    </section>
  );
}
