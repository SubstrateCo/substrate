import { hiddenConversation, type AgentWorkPlace } from "@substrate/contracts/agent-work";
import type { AgentAvatarCode } from "@substrate/contracts/agents";
import { conversationName } from "@substrate/contracts/messaging/conversations";

import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";

import type { ReactNode } from "react";

import { AttentionEntryBody } from "../../attention/attention-entry-body";
import { optionField, useAgentsSearch } from "../../work-hooks";
import { AttentionAgentAvatar, WorkStatusTag } from "../../work-ui";
import { WorkList, type WorkListGroup } from "../work-list";
import { ContentNotice } from "@/components/feedback/content-notice";
import { FilterBar } from "@/components/filters";
import { PageBody, WorkConsoleLayout } from "@/components/layout/page-layout";
import { PageHeader } from "@/components/layout/page-layout/page-header";
import { PageMobileBackButton } from "@/components/layout/page-layout/page-mobile-back-button";
import { RecordSection } from "@/components/layout/record-section";
import { actorFilterOptions } from "@/components/people/actor-filter-options";
import { Timestamp } from "@/components/time/timestamp";
import { Button } from "@/components/ui/button";
import { Heading } from "@/components/ui/heading";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import {
  attentionAgent,
  attentionEntries,
  type AttentionEntry,
  type AttentionGroup,
} from "@/lib/agent-work/attention/inbox";
import type { Conversation } from "@/lib/messaging/conversations";
import { agentLink, messageLink } from "@/lib/navigation/record-links";
import { resourceState } from "@/lib/resource-state";
import { useNeedsYouAgents } from "@/queries/agent-work/needs-you";
import { agentStatusOptions, needsYouOptions } from "@/queries/agent-work/server";
import { conversationsQueryOptions } from "@/queries/messaging/options";
import { useRealtimeLive } from "@/queries/realtime/health";
import {
  ArrowLeft,
  ArrowRight,
  ArrowUpRight,
  Bot,
  CheckCheck,
  Hand,
  MessageCircle,
  RotateCcw,
} from "lucide-react";

const groupMeta: Record<
  AttentionGroup,
  { icon: WorkListGroup["icon"]; status: string; detail: string }
> = {
  Questions: { icon: MessageCircle, status: "Answer needed", detail: "Needs your answer" },
  Approvals: { icon: Hand, status: "Approval needed", detail: "Needs your approval" },
  Recovery: { icon: RotateCcw, status: "Decision needed", detail: "Needs a decision" },
};

function entrySource(
  entry: AttentionEntry,
  organizationId: string,
  conversations?: readonly Conversation[],
) {
  if (entry.kind === "agent") return { label: "Open this agent’s work", link: undefined };
  if (entry.kind === "request") {
    const { place } = entry.request;
    if (place.access === "hidden") return { label: hiddenConversation, link: undefined };
    if (place.access === "none") return { label: "Not from a message", link: undefined };
    return {
      label: place.conversationName,
      link: messageLink(organizationId, place.conversationId, place.anchorMessageId ?? undefined),
    };
  }
  let place: AgentWorkPlace;
  if (entry.kind === "collaboration") place = entry.collaboration.place;
  else if (entry.kind === "turn") place = entry.turn.place;
  else place = entry.item.place;
  const conversation = conversations?.find((conv) => conv.id === place?.conversationId);
  if (!place || !conversation) return { label: hiddenConversation, link: undefined };
  return {
    label: conversationName(conversation),
    link: messageLink(organizationId, place.conversationId, place.threadId ?? undefined),
  };
}

function entryTurnId(entry: AttentionEntry) {
  if (entry.kind === "request") return entry.request.turnId;
  if (entry.kind === "turn") return entry.turn.id;
  if (entry.kind === "item") return entry.item.turnId ?? undefined;
  if (entry.kind === "collaboration") return entry.collaboration.id;
  return undefined;
}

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
  const realtimeLive = useRealtimeLive(organizationId);
  const needsYou = useQuery(needsYouOptions(userId, organizationId, realtimeLive));
  const conversations = useQuery(conversationsQueryOptions(organizationId));
  const [search, setSearch] = useAgentsSearch();
  const listed = resourceState(needsYou).data;
  const needingAgents = useNeedsYouAgents(
    listed,
    useQuery(agentStatusOptions(userId, organizationId, realtimeLive)),
  );
  const entries = attentionEntries(listed, needingAgents);
  const avatars = new Map(agentAvatars.map((entry) => [entry.id, entry.avatar]));
  const agents = [
    ...new Map(
      entries.map((entry) => {
        const agent = attentionAgent(entry);
        return [agent.id, { id: agent.id, name: agent.name }];
      }),
    ).values(),
  ].sort((a, b) => a.name.localeCompare(b.name));
  const filter = agents.some((agent) => agent.id === search.agentFilter)
    ? search.agentFilter!
    : "all";
  const filtered = entries.filter(
    (entry) => filter === "all" || attentionAgent(entry).id === filter,
  );
  const selected = entries.find((entry) => entry.id === selectedId);
  const convData = resourceState(conversations).data;
  const groups: WorkListGroup[] = (["Questions", "Approvals", "Recovery"] as const).map(
    (label) => ({
      label,
      listLabel: label,
      icon: groupMeta[label].icon,
      rows: filtered
        .filter((entry) => entry.group === label)
        .map((entry) => {
          const agent = attentionAgent(entry);
          const place = entrySource(entry, organizationId, convData).label;
          return {
            id: entry.id,
            subject: entry.subject,
            context: place === agent.name ? "" : place,
            media: (
              <AttentionAgentAvatar avatar={avatars.get(agent.id) ?? null} name={agent.name} />
            ),
            createdAt: entry.createdAt,
            selected: selected?.id === entry.id,
            status: { tone: "attention", label: groupMeta[label].status },
          };
        }),
    }),
  );
  let detail: ReactNode;
  if (selected) {
    const agent = attentionAgent(selected);
    const place = entrySource(selected, organizationId, convData);
    detail = (
      <section
        key={selected.id}
        aria-label="Decision details"
        className="flex min-h-0 min-w-0 flex-1 flex-col wrap-anywhere"
      >
        <div className="flex flex-wrap items-center justify-between gap-2 border-b px-4 py-2">
          <Button type="button" variant="ghost" size="sm" touchTarget="coarse" onClick={onBack}>
            <ArrowLeft aria-hidden="true" />
            Back to inbox
          </Button>
          <Button asChild variant="ghost" size="sm" touchTarget="coarse">
            <Link
              {...agentLink(organizationId, agent.id, {
                view: "work",
                turnId: entryTurnId(selected),
              })}
            >
              Open agent
              <ArrowRight aria-hidden="true" />
            </Link>
          </Button>
        </div>
        <PageBody width="reading">
          <header className="grid min-w-0 gap-2">
            <Heading level={2} variant="record">
              {selected.subject}
            </Heading>
            <div className="flex flex-wrap items-center gap-2">
              <WorkStatusTag
                status={{ tone: "attention", label: groupMeta[selected.group].detail }}
              />
              <AttentionAgentAvatar avatar={avatars.get(agent.id) ?? null} name={agent.name} />
              <span className="text-sm">{agent.name}</span>
              <span className="text-xs text-muted-foreground">
                Waiting <Timestamp value={selected.createdAt} />
              </span>
            </div>
          </header>
          <RecordSection title="From">
            {place.link ? (
              <Link
                {...place.link}
                className="flex w-fit max-w-full items-center gap-2 text-sm wrap-anywhere text-primary hover:underline [@media(pointer:coarse)]:min-h-11"
              >
                In {place.label}
                <ArrowUpRight aria-hidden="true" className="size-3.5 shrink-0" />
              </Link>
            ) : (
              <p className="text-sm text-muted-foreground">{place.label}</p>
            )}
          </RecordSection>
          <RecordSection
            title={selected.group === "Recovery" ? "What happens next" : "Your response"}
          >
            <AttentionEntryBody key={selected.id} entry={selected} />
          </RecordSection>
        </PageBody>
      </section>
    );
  } else if (selectedId && entries.length && !needsYou.error) {
    detail = (
      <PageBody width="reading">
        <div className="grid w-fit shrink-0">
          <Button type="button" variant="ghost" size="sm" onClick={onBack}>
            Back to inbox
          </Button>
        </div>
        <ContentNotice
          title="This item no longer needs you"
          description="It may have been answered, dismissed, or expired. Choose another decision from the inbox."
        />
      </PageBody>
    );
  }
  const count = filtered.length;
  return (
    <WorkConsoleLayout
      label="Needs you inbox"
      header={
        <>
          <PageHeader
            variant="pane"
            leading={<PageMobileBackButton label="Back to agents" />}
            title="Needs you"
            icon={<Hand aria-hidden="true" className="size-5" />}
          />
          {(count > 0 || agents.length > 1) && (
            <div className="flex flex-wrap items-center justify-between gap-2 border-b px-4 py-3">
              {count > 0 && (
                <p className="text-xs text-muted-foreground">
                  {count} pending {count === 1 ? "decision" : "decisions"} · Oldest first
                </p>
              )}
              {agents.length > 1 && (
                <FilterBar
                  aria-label="Needs you filters"
                  value={filter === "all" ? {} : { agent: { operator: "is", values: [filter] } }}
                  fields={[
                    optionField(
                      "agent",
                      "Agent",
                      Bot,
                      actorFilterOptions(
                        agents.map((agent) => ({
                          type: "agent",
                          entityId: agent.id,
                          name: agent.name,
                          avatar: avatars.get(agent.id) ?? null,
                        })),
                      ),
                    ),
                  ]}
                  onValueChange={(value) =>
                    setSearch({
                      agentFilter: value.agent?.values[0],
                      attentionId: undefined,
                      section: "needs-you",
                    })
                  }
                />
              )}
            </div>
          )}
        </>
      }
      list={
        <WorkList
          groups={groups}
          loading={needsYou.isPending}
          error={needsYou.error}
          onRetry={() => void needsYou.refetch()}
          onSelect={onSelect}
          empty={
            <ContentNotice
              icon={CheckCheck}
              title={filter === "all" ? "Nothing needs you" : "Nothing needs you from this agent"}
              description="Pending questions, approvals, and recovery decisions appear here. Finished work stays in each agent’s Work history."
            />
          }
        />
      }
      detail={detail}
    />
  );
}
