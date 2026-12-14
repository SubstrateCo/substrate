import { hiddenConversation, type AgentWorkPlace } from "@substrate/contracts/agent-work";
import type { AgentAvatarCode } from "@substrate/contracts/agents";
import { conversationName } from "@substrate/contracts/messaging/conversations";

import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";

import type { ReactNode } from "react";

import { AttentionEntryBody } from "../../attention/attention-entry-body";
import { AttentionAgentAvatar, WorkStatusTag } from "../../work-ui";
import { useAgentsSearch } from "../use-agents-search";
import { WorkList, type WorkListGroup } from "../work-list";
import { WorkConsoleLayout } from "./work-console-layout";
import { ContentNotice } from "@/components/feedback/content-notice";
import { FilterBar } from "@/components/filters";
import { PageHeader } from "@/components/layout/page-header";
import { MobileBackButton } from "@/components/layout/page-layout/mobile-back-button";
import { RecordSection } from "@/components/layout/record-section";
import { ActorKindTag } from "@/components/people/actor-avatar";
import { actorFilterOptions } from "@/components/people/actor-filter-options";
import { Timestamp } from "@/components/time/timestamp";
import { Button } from "@/components/ui/button";
import { Heading } from "@/components/ui/heading";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { actorIdentity } from "@/lib/actors/identity";
import {
  attentionAgent,
  attentionEntries,
  type AttentionEntry,
  type AttentionGroup,
} from "@/lib/agent-work/attention/inbox";
import { conversationPlace } from "@/lib/agent-work/attention/place";
import { proposalRecordIds } from "@/lib/agent-work/requests/proposal-target";
import { requestCannotRun } from "@/lib/agent-work/requests/requests";
import {
  agentLink,
  assistantLink,
  messageLink,
  type RecordLink,
} from "@/lib/navigation/record-links";
import { resourceState } from "@/lib/resource-state";
import { useNeedsYouAgents } from "@/queries/agent-work/needs-you";
import { agentStatusOptions, needsYouOptions } from "@/queries/agent-work/server";
import { recordLabelsOptions } from "@/queries/context/links";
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

/** Where an entry comes from. The row shows `label`; a link shows `text`. */
type EntrySource = { label: string; text?: string; link?: RecordLink };

const placeLinkClass =
  "flex w-fit max-w-full items-center gap-2 text-sm wrap-anywhere text-primary hover:underline [@media(pointer:coarse)]:min-h-11";

const detailLabels: Record<AttentionGroup, string> = {
  Questions: "Needs your answer",
  Approvals: "Needs your approval",
  Recovery: "Needs a decision",
};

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
  const agentId = search.agentFilter ?? "all";
  const listed = resourceState(needsYou).data;
  const needingAgents = useNeedsYouAgents(
    listed,
    useQuery(agentStatusOptions(userId, organizationId, realtimeLive)),
  );
  const entries = attentionEntries(listed, needingAgents);
  // A proposal's one named record, by title when the owner can open it, tells rows apart.
  const targetOf = (entry: AttentionEntry) => {
    const action = entry.kind === "request" ? entry.request.proposal?.action : undefined;
    const ids = action ? proposalRecordIds(action) : [];
    return ids.length === 1 ? ids[0] : undefined;
  };
  const labels = useQuery(
    recordLabelsOptions(
      organizationId,
      entries.flatMap((entry) => targetOf(entry) ?? []),
    ),
  );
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
  const subjectOf = (entry: AttentionEntry) => {
    const id = targetOf(entry);
    const title = id && labels.data?.find((label) => label.id === id)?.title;
    return title ? `${entry.subject}: ${title}` : entry.subject;
  };
  /** An external assistant's request carries the assistant's look and provider. */
  const assistantOf = (entry: AttentionEntry) =>
    // An external agent's request has no turn; its agent names its provider and look.
    entry.kind === "request" && entry.request.turnId === null ? entry.request.agent : undefined;
  const avatarOf = (entry: AttentionEntry, agentId: string) =>
    assistantOf(entry)?.avatar ??
    agentAvatars.find((candidate) => candidate.id === agentId)?.avatar ??
    null;
  const source = (entry: AttentionEntry): EntrySource => {
    if (entry.kind === "agent") return { label: "Open this agent’s work" };
    if (entry.kind === "request") {
      const place = entry.request.place;
      if (place.access === "hidden") return { label: hiddenConversation };
      // An assistant's request without an item names no conversation; an agent's is a routine's.
      if (place.access === "none")
        return { label: assistantOf(entry) ? "No conversation" : "Not from a message" };
      return {
        ...conversationPlace(place.conversationKind, place.conversationName),
        link: messageLink(organizationId, place.conversationId, place.anchorMessageId ?? undefined),
      };
    }
    let place: AgentWorkPlace;
    if (entry.kind === "collaboration") place = entry.collaboration.place;
    else if (entry.kind === "turn") place = entry.turn.place;
    else place = entry.item.place;
    const conversation = resourceState(conversations).data?.find(
      (conversation) => conversation.id === place?.conversationId,
    );
    if (!place || !conversation) return { label: hiddenConversation };
    return {
      ...conversationPlace(conversation.kind, conversationName(conversation)),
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
  /** "Agent" for an agent, the provider for an assistant. */
  const kindTagOf = (entry: AttentionEntry, name: string) => (
    <ActorKindTag
      actor={actorIdentity({ type: "agent", name, provider: assistantOf(entry)?.provider })}
      size="sm"
    />
  );
  /** A proposal that can no longer run asks the owner to look, as recovery work does. */
  const labelGroup = (entry: AttentionEntry): AttentionGroup =>
    entry.kind === "request" && requestCannotRun(entry.request) ? "Recovery" : entry.group;
  for (const entry of filtered) {
    const agent = attentionAgent(entry);
    // Every row names who it is from, of either kind, then where: the conversation or none.
    groups
      .find((group) => group.label === entry.group)!
      .rows.push({
        id: entry.id,
        subject: subjectOf(entry),
        byline: { name: agent.name, tag: kindTagOf(entry, agent.name) },
        context: source(entry).label,
        media: <AttentionAgentAvatar avatar={avatarOf(entry, agent.id)} name={agent.name} />,
        createdAt: entry.createdAt,
        selected: selected?.id === entry.id,
        status: { tone: "attention", label: statusLabels[labelGroup(entry)] },
      });
  }
  let detail: ReactNode;
  if (selected) {
    const agent = attentionAgent(selected);
    const place = source(selected);
    let turnId: string | undefined;
    // An assistant has no turns: its request opens the assistant.
    if (selected.kind === "request") turnId = selected.request.turnId ?? undefined;
    if (selected.kind === "turn") turnId = selected.turn.id;
    if (selected.kind === "item") turnId = selected.item.turnId ?? undefined;
    const assistant = assistantOf(selected);
    if (selected.kind === "collaboration") turnId = selected.collaboration.id;
    detail = (
      <section
        key={selected.id}
        aria-label="Decision details"
        className="flex min-h-0 min-w-0 flex-1 flex-col"
      >
        <div className="flex flex-wrap items-center justify-between gap-2 border-b px-4 py-2">
          <Button type="button" variant="ghost" size="sm" touchTarget="coarse" onClick={onBack}>
            <ArrowLeft aria-hidden="true" />
            Back to inbox
          </Button>
          <Button asChild variant="ghost" size="sm" touchTarget="coarse">
            {assistant ? (
              <Link {...assistantLink(organizationId, agent.id)}>
                Open assistant
                <ArrowRight aria-hidden="true" />
              </Link>
            ) : (
              <Link {...agentLink(organizationId, agent.id, { view: "work", turnId })}>
                Open agent
                <ArrowRight aria-hidden="true" />
              </Link>
            )}
          </Button>
        </div>
        <div className="min-h-0 min-w-0 flex-1 overflow-y-auto overscroll-contain p-4 sm:p-6">
          <div className="mx-auto grid w-full max-w-3xl min-w-0 content-start gap-6 wrap-anywhere">
            <header className="grid min-w-0 gap-2">
              <Heading level={2} variant="record">
                {subjectOf(selected)}
              </Heading>
              <div className="flex flex-wrap items-center gap-2">
                <WorkStatusTag
                  status={{ tone: "attention", label: detailLabels[labelGroup(selected)] }}
                />
                <AttentionAgentAvatar avatar={avatarOf(selected, agent.id)} name={agent.name} />
                <span className="text-sm">{agent.name}</span>
                {kindTagOf(selected, agent.name)}
                <span className="text-xs text-muted-foreground">
                  Waiting <Timestamp value={selected.createdAt} />
                </span>
              </div>
            </header>
            <RecordSection title="From">
              {place.link ? (
                <Link {...place.link} className={placeLinkClass}>
                  {place.text ?? place.label}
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
          </div>
        </div>
      </section>
    );
  } else if (selectedId && entries.length && !needsYou.error) {
    detail = (
      <div className="flex min-h-0 flex-1 flex-col gap-4 p-4">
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
  const count = filtered.length;
  return (
    <WorkConsoleLayout
      label="Needs you inbox"
      header={
        <>
          <PageHeader
            variant="pane"
            leading={<MobileBackButton label="Back to agents" />}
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
                    {
                      id: "agent",
                      label: "Agent",
                      icon: Bot,
                      kind: "option",
                      operators: ["is"],
                      options: actorFilterOptions(
                        agents.map((agent) => ({
                          type: "agent",
                          entityId: agent.id,
                          name: agent.name,
                          avatar:
                            agentAvatars.find((entry) => entry.id === agent.id)?.avatar ?? null,
                        })),
                      ),
                    },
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
