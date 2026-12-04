import { Link, type LinkProps } from "@tanstack/react-router";

import type { ReactNode } from "react";

import { WorkStatusTag } from "../../work-status-tag";
import { RecordSection } from "@/components/layout/record-section";
import { Timestamp } from "@/components/time/timestamp";
import { Button } from "@/components/ui/button";
import { Heading } from "@/components/ui/heading";
import type { AttentionGroup } from "@/lib/agent-work/attention/inbox";
import { ArrowLeft, ArrowRight } from "lucide-react";

export function NeedsYouDetailView({
  subject,
  group,
  agent,
  agentLink,
  createdAt,
  source,
  children,
  onBack,
}: {
  subject: string;
  group: AttentionGroup;
  agent: ReactNode;
  agentLink: LinkProps;
  createdAt: string;
  source: ReactNode;
  children: ReactNode;
  onBack: () => void;
}) {
  const labels = {
    Questions: "Needs your answer",
    Approvals: "Needs your approval",
    Recovery: "Needs a decision",
  };
  return (
    <section aria-label="Decision details" className="flex min-h-0 min-w-0 flex-1 flex-col">
      <div className="flex items-center justify-between gap-2 border-b px-4 py-2">
        <Button type="button" variant="ghost" size="sm" onClick={onBack}>
          <ArrowLeft aria-hidden="true" />
          Back to inbox
        </Button>
        <Button asChild variant="ghost" size="sm">
          <Link {...agentLink}>
            Open agent
            <ArrowRight aria-hidden="true" />
          </Link>
        </Button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto p-6">
        <div className="mx-auto grid w-full max-w-3xl content-start gap-6">
          <header className="grid gap-2">
            <Heading level={2} variant="record">
              {subject}
            </Heading>
            <div className="flex flex-wrap items-center gap-2">
              <WorkStatusTag status={{ tone: "attention", label: labels[group] }} />
              {agent}
              <span className="text-xs text-muted-foreground">
                Waiting <Timestamp value={createdAt} />
              </span>
            </div>
          </header>
          <RecordSection title="From">{source}</RecordSection>
          <RecordSection title={group === "Recovery" ? "What happens next" : "Your response"}>
            {children}
          </RecordSection>
        </div>
      </div>
    </section>
  );
}
