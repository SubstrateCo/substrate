import type { AgentAvatarCode } from "@substrate/contracts/agents";

import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";

import { useState, type ReactNode } from "react";

import { NeedsAttention } from "../needs-attention";
import { RequestCard } from "../requests/request-card";
import { AttentionAgentAvatar } from "./attention-agent-avatar";
import { NeedsYouDetailView } from "./needs-you-detail-view";
import { NeedsYouView } from "./needs-you-view";
import { UncertainInput } from "./uncertain-input";
import type { WorkListGroup } from "./work-list";
import { ContentNotice } from "@/components/feedback/content-notice";
import { Button } from "@/components/ui/button";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import {
  attentionAgent,
  attentionEntries,
  type AttentionEntry,
} from "@/lib/agent-work/attention-inbox";
import { hiddenConversation } from "@/lib/agent-work/hidden-records";
import { conversationName } from "@/lib/messaging/conversations";
import { agentLink, messageLink } from "@/lib/navigation/record-links";
import { resourceState } from "@/lib/resource-state";
import { needsYouOptions } from "@/queries/agent-work/server";
import { conversationsQueryOptions } from "@/queries/messaging/options";
import { ArrowUpRight, Hand, MessageCircle, RotateCcw } from "lucide-react";

const placeLinkClass = "flex w-fit items-center gap-2 text-sm text-primary hover:underline";

export function NeedsYou({
  selectedId,
  onSelect,
  onBack,
  agentAvatars,
}: {
  selectedId?: string;
  onSelect: (id: string) => void;
  onBack: () => void;
  agentAvatars: { id: string; avatar: AgentAvatarCode | null }[];
}) {
  const { userId, organizationId } = useWorkspaceScope();
  const needsYou = useQuery({
    ...needsYouOptions(userId, organizationId),
    refetchInterval: 30_000,
  });
  const conversations = useQuery(conversationsQueryOptions(organizationId));
  const [agentId, setAgentId] = useState("all");
  const entries = attentionEntries(resourceState(needsYou).data);
  const agents = [
    ...new Map(
      entries.map((entry) => {
        const agent = attentionAgent(entry);
        return [agent.id, { id: agent.id, name: agent.name }];
      }),
    ).values(),
  ].sort((a, b) => a.name.localeCompare(b.name));
  const filter = agents.some((agent) => agent.id === agentId) ? agentId : "all";
  const filtered = entries.filter(
    (entry) => filter === "all" || attentionAgent(entry).id === filter,
  );
  const selected = entries.find((entry) => entry.id === selectedId);
  const source = (entry: AttentionEntry) => {
    if (entry.kind === "agent") return { label: "Open this agent’s work", link: undefined };
    if (entry.kind === "request") {
      const place = entry.request.place;
      if (place.access === "hidden") return { label: hiddenConversation, link: undefined };
      if (place.access === "none") return { label: "Not from a message", link: undefined };
      return {
        label: place.conversationName,
        link: messageLink(organizationId, place.conversationId, place.anchorMessageId ?? undefined),
      };
    }
    const place = entry.kind === "turn" ? entry.turn.place : entry.item.place;
    const conversation = resourceState(conversations).data?.find(
      (conversation) => conversation.id === place?.conversationId,
    );
    if (!place || !conversation) return { label: hiddenConversation, link: undefined };
    return {
      label: conversationName(conversation),
      link: messageLink(organizationId, place.conversationId, place.threadId ?? undefined),
    };
  };
  const groups: WorkListGroup[] = [
    { label: "Questions", listLabel: "Questions", icon: MessageCircle, rows: [] },
    { label: "Approvals", listLabel: "Approvals", icon: Hand, rows: [] },
    { label: "Recovery", listLabel: "Recovery", icon: RotateCcw, rows: [] },
  ];
  const statusLabels = {
    Questions: "Answer needed",
    Approvals: "Approval needed",
    Recovery: "Decision needed",
  };
  for (const entry of filtered) {
    const agent = attentionAgent(entry);
    const place = source(entry).label;
    groups
      .find((group) => group.label === entry.group)!
      .rows.push({
        id: entry.id,
        subject: entry.subject,
        context: place === agent.name ? "" : place,
        media: (
          <AttentionAgentAvatar
            avatar={agentAvatars.find((entry) => entry.id === agent.id)?.avatar ?? null}
            name={agent.name}
          />
        ),
        createdAt: entry.createdAt,
        selected: selected?.id === entry.id,
        status: { tone: "attention", label: statusLabels[entry.group] },
      });
  }
  let detail: ReactNode;
  if (selected) {
    const agent = attentionAgent(selected);
    const place = source(selected);
    let turnId: string | undefined;
    if (selected.kind === "request") turnId = selected.request.turnId;
    if (selected.kind === "turn") turnId = selected.turn.id;
    if (selected.kind === "item") turnId = selected.item.turnId ?? undefined;
    let body: ReactNode;
    if (selected.kind === "request")
      body = <RequestCard key={selected.id} request={selected.request} inline />;
    if (selected.kind === "turn")
      body = (
        <NeedsAttention
          turn={selected.turn}
          agentName={agent.name}
          uncertainItemIds={selected.uncertainItemIds}
        />
      );
    if (selected.kind === "item") body = <UncertainInput item={selected.item} />;
    if (selected.kind === "agent")
      body = (
        <p className="text-sm text-muted-foreground">
          Open the agent’s work to review what stopped and choose how to continue.
        </p>
      );
    detail = (
      <NeedsYouDetailView
        key={selected.id}
        subject={selected.subject}
        group={selected.group}
        agent={
          <AttentionAgentAvatar
            avatar={agentAvatars.find((entry) => entry.id === agent.id)?.avatar ?? null}
            name={agent.name}
          />
        }
        agentLink={agentLink(organizationId, agent.id, { view: "work", turnId })}
        createdAt={selected.createdAt}
        onBack={onBack}
        source={
          place.link ? (
            <Link {...place.link} className={placeLinkClass}>
              In {place.label}
              <ArrowUpRight aria-hidden="true" className="size-3.5" />
            </Link>
          ) : (
            <p className="text-sm text-muted-foreground">{place.label}</p>
          )
        }
      >
        {body}
      </NeedsYouDetailView>
    );
  } else if (selectedId && entries.length && !needsYou.error) {
    detail = (
      <div className="grid content-start gap-4 p-4">
        <Button type="button" variant="ghost" size="sm" className="w-fit" onClick={onBack}>
          Back to inbox
        </Button>
        <ContentNotice
          title="This item no longer needs you"
          description="It may have been answered, dismissed, or expired. Choose another decision from the inbox."
        />
      </div>
    );
  }
  return (
    <NeedsYouView
      groups={groups}
      count={filtered.length}
      agentId={filter}
      agents={agents}
      onAgentChange={(id) => {
        setAgentId(id);
        onBack();
      }}
      loading={needsYou.isPending}
      error={needsYou.error}
      onRetry={() => void needsYou.refetch()}
      onSelect={onSelect}
      detail={detail}
    />
  );
}
