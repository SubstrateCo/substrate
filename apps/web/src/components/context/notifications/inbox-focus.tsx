import { Link } from "@tanstack/react-router";

import type { ReactNode } from "react";

import {
  navigateInboxRows,
  type FocusInvitation,
  type FocusItem,
  type FocusRoutine,
  type FocusWork,
  type Notification,
} from "./inbox-model";
import { InboxUpdateRow } from "./inbox-updates";
import { AttentionEntryBody } from "@/components/agent-work/attention/attention-entry-body";
import { entityKinds } from "@/components/context/entity-kinds";
import { IconAction } from "@/components/feedback/actions/icon-action";
import { PendingButton } from "@/components/feedback/actions/pending-button";
import { ContentNotice } from "@/components/feedback/content-notice";
import { ErrorState } from "@/components/feedback/states/error-state";
import { LoadingState } from "@/components/feedback/states/loading-state";
import { StaleNotice } from "@/components/feedback/states/stale-notice";
import { PageHeader } from "@/components/layout/page-header";
import { RecordSection } from "@/components/layout/record-section";
import { DueDate } from "@/components/time/due-date";
import { Timestamp } from "@/components/time/timestamp";
import { Button } from "@/components/ui/button";
import { Heading } from "@/components/ui/heading";
import { Item, ItemContent, ItemDescription, ItemMedia, ItemTitle } from "@/components/ui/item";
import { Pressable } from "@/components/ui/pressable";
import { attentionAgent, type AttentionEntry } from "@/lib/agent-work/attention/inbox";
import { agentLink, messageLink, recordLink } from "@/lib/navigation/record-links";
import { cn } from "cn";
import {
  ArrowLeft,
  ArrowUpRight,
  Check,
  CheckCheck,
  Hand,
  ListTodo,
  Mail,
  MessageCircle,
  Repeat,
  RotateCcw,
} from "lucide-react";

const reasons = {
  Questions: "Answer needed",
  Approvals: "Approval needed",
  Recovery: "Recovery needed",
};
const icons = { Questions: MessageCircle, Approvals: Hand, Recovery: RotateCcw };
const DealIcon = entityKinds.deal.icon;

const invitationLabels = {
  sharing: { subject: "Connect", context: "Sharing request" },
  workspace: { subject: "Join", context: "Workspace invitation" },
};

function invitationLink(invitation: FocusInvitation) {
  return invitation.kind === "sharing"
    ? { to: "/accept-sharing/$invitationId" as const, params: { invitationId: invitation.id } }
    : { to: "/accept-invitation/$invitationId" as const, params: { invitationId: invitation.id } };
}

function workLink(organizationId: string, work: FocusWork) {
  return recordLink(organizationId, {
    entityType: work.entityType,
    entityId: work.entityId,
    location: work.location,
  });
}

/** When the row is due: today, or overdue since its date. */
function dueLabel(work: FocusWork, today: string) {
  if (work.dueDate === today) return "Due today";
  return (
    <>
      Overdue · <DueDate value={work.dueDate} />
    </>
  );
}

export function InboxFocus({
  entries,
  routines,
  messages,
  work,
  invitations,
  today,
  selectedId,
  onSelect,
  messagePending,
  onOpenMessage,
  onReadMessage,
  loading,
  error,
  onRetry,
  organizationId,
}: {
  entries: AttentionEntry[];
  routines: FocusRoutine[];
  messages: Notification[];
  work: FocusWork[];
  invitations: FocusInvitation[];
  today: string;
  selectedId?: string;
  onSelect: (item: FocusItem) => void;
  messagePending: boolean;
  onOpenMessage: (id: string) => void;
  onReadMessage: (id: string, read: boolean) => void;
  loading: boolean;
  error: boolean;
  onRetry: () => void;
  organizationId: string;
}) {
  if (loading) return <LoadingState label="Loading your next actions" variant="compact" />;
  const decisions = entries.length + routines.length;
  const empty = !decisions && !messages.length && !work.length && !invitations.length;
  if (empty && error) return <ErrorState title="Couldn't load your focus" onRetry={onRetry} />;
  return (
    <div className="mx-auto grid w-full max-w-3xl content-start gap-6">
      {error && (
        <StaleNotice title="Some actions may be missing or out of date." onRetry={onRetry} />
      )}
      {empty ? (
        <ContentNotice
          icon={CheckCheck}
          title="Nothing needs your action"
          description="Decisions, messages for you, due work and invitations appear here. Updates keeps everything else."
        />
      ) : (
        <>
          {decisions > 0 && (
            <RecordSection title="Needs your decision" count={decisions}>
              <ul
                aria-label="Pending decisions"
                className="grid gap-px"
                onKeyDown={navigateInboxRows}
              >
                {entries.map((entry) => {
                  const Icon = icons[entry.group];
                  return (
                    <FocusRow
                      key={entry.id}
                      subject={entry.subject}
                      context={`${attentionAgent(entry).name} · ${reasons[entry.group]}`}
                      icon={<Icon aria-hidden="true" className="size-4 text-muted-foreground" />}
                      selected={selectedId === entry.id}
                      onSelect={() => onSelect({ kind: "decision", entry })}
                    />
                  );
                })}
                {routines.map((routine) => (
                  <FocusRow
                    key={routine.id}
                    subject={routine.name}
                    context={`${routine.agent.name} · Routine approval needed`}
                    icon={<Repeat aria-hidden="true" className="size-4 text-muted-foreground" />}
                    selected={selectedId === `routine:${routine.id}`}
                    onSelect={() => onSelect({ kind: "routine", routine })}
                  />
                ))}
              </ul>
            </RecordSection>
          )}
          {messages.length > 0 && (
            <RecordSection title="Messages for you" count={messages.length}>
              <ul
                aria-label="Messages for you"
                className="grid gap-px"
                onKeyDown={navigateInboxRows}
              >
                {messages.map((message) => (
                  <InboxUpdateRow
                    key={message.id}
                    item={message}
                    pending={messagePending}
                    onOpen={() => onOpenMessage(message.id)}
                    onRead={(read) => onReadMessage(message.id, read)}
                  />
                ))}
              </ul>
            </RecordSection>
          )}
          {work.length > 0 && (
            <RecordSection
              title="Due & overdue"
              count={work.length}
              actions={
                <Button variant="ghost" size="xs" asChild>
                  <Link to="/tasks" search={{ workspaceId: organizationId }}>
                    All tasks
                  </Link>
                </Button>
              }
            >
              <ul
                aria-label="Work needing attention"
                className="grid gap-px"
                onKeyDown={navigateInboxRows}
              >
                {work.map((row) => {
                  const Icon = row.entityType === "task" ? ListTodo : DealIcon;
                  return (
                    <FocusRow
                      key={row.entityId}
                      subject={row.title}
                      context={
                        <>
                          {row.context ?? "Deal"} · {dueLabel(row, today)}
                        </>
                      }
                      icon={<Icon aria-hidden="true" className="size-4 text-muted-foreground" />}
                      selected={selectedId === `entity:${row.entityId}`}
                      onSelect={() => onSelect({ kind: "work", work: row })}
                    />
                  );
                })}
              </ul>
            </RecordSection>
          )}
          {invitations.length > 0 && (
            <RecordSection title="Invitations" count={invitations.length}>
              <ul aria-label="Invitations" className="grid gap-px" onKeyDown={navigateInboxRows}>
                {invitations.map((invitation) => {
                  const label = invitationLabels[invitation.kind];
                  return (
                    <FocusRow
                      key={`${invitation.kind}:${invitation.id}`}
                      subject={`${label.subject} ${invitation.organizationName}`}
                      context={label.context}
                      icon={<Mail aria-hidden="true" className="size-4 text-muted-foreground" />}
                      selected={selectedId === `${invitation.kind}:${invitation.id}`}
                      onSelect={() => onSelect({ kind: "invitation", invitation })}
                    />
                  );
                })}
              </ul>
            </RecordSection>
          )}
        </>
      )}
    </div>
  );
}

function FocusRow({
  subject,
  context,
  icon,
  selected,
  onSelect,
}: {
  subject: string;
  context: ReactNode;
  icon: ReactNode;
  selected: boolean;
  onSelect: () => void;
}) {
  return (
    <li className="min-w-0">
      {/* oxlint-disable-next-line shadcn/no-restyle -- Selection belongs to the inbox row, not its text control. */}
      <Item size="xs" className={cn("relative", selected && "bg-row-selected")}>
        <ItemMedia>{icon}</ItemMedia>
        <ItemContent className="min-w-0">
          <ItemTitle className="max-w-full min-w-0">
            <Pressable
              data-inbox-row
              focus="stretched"
              onClick={onSelect}
              aria-pressed={selected}
              className="min-w-0 truncate text-left"
            >
              {subject}
            </Pressable>
          </ItemTitle>
          <ItemDescription>{context}</ItemDescription>
        </ItemContent>
      </Item>
    </li>
  );
}

export function FocusDetail({
  item,
  organizationId,
  completing,
  onComplete,
  onBack,
}: {
  item: FocusItem;
  organizationId: string;
  completing: boolean;
  onComplete: (work: FocusWork) => void;
  onBack: () => void;
}) {
  if (item.kind === "work") {
    const work = item.work;
    const task = work.entityType === "task";
    return (
      <InboxDetail
        title={work.title}
        label={task ? "Assigned to you" : "You own this deal"}
        context={work.context ?? undefined}
        onBack={onBack}
      >
        <p className="text-sm text-muted-foreground">
          {task ? "Due" : "Expected to close"} <DueDate value={work.dueDate} />
        </p>
        <div className="flex flex-wrap gap-2">
          {task && (
            <PendingButton size="sm" pending={completing} onClick={() => onComplete(work)}>
              <Check aria-hidden="true" />
              Complete
            </PendingButton>
          )}
          <Button variant="outline" size="sm" asChild>
            <Link {...workLink(organizationId, work)}>
              {task ? "Open task" : "Open deal"} <ArrowUpRight aria-hidden="true" />
            </Link>
          </Button>
        </div>
      </InboxDetail>
    );
  }
  if (item.kind === "routine") {
    const routine = item.routine;
    return (
      <InboxDetail
        title={routine.name}
        label="Routine approval needed"
        context={routine.agent.name}
        onBack={onBack}
      >
        <p className="text-sm text-muted-foreground">
          {routine.agent.name} changed this routine. It runs again after you approve it.
        </p>
        <Button variant="outline" size="sm" className="justify-self-start" asChild>
          <Link {...agentLink(organizationId, routine.agent.id, { section: "routines" })}>
            Review routine <ArrowUpRight aria-hidden="true" />
          </Link>
        </Button>
      </InboxDetail>
    );
  }
  if (item.kind === "invitation") {
    const invitation = item.invitation;
    const label = invitationLabels[invitation.kind];
    return (
      <InboxDetail
        title={`${label.subject} ${invitation.organizationName}`}
        label={label.context}
        onBack={onBack}
      >
        <p className="text-sm text-muted-foreground">
          Expires <Timestamp value={invitation.expiresAt} format="relative" />
        </p>
        <Button variant="outline" size="sm" className="justify-self-start" asChild>
          <Link {...invitationLink(invitation)}>
            Review invitation <ArrowUpRight aria-hidden="true" />
          </Link>
        </Button>
      </InboxDetail>
    );
  }
  const entry = item.entry;
  const agent = attentionAgent(entry);
  const place = entry.kind === "request" ? entry.request.place : undefined;
  return (
    <InboxDetail
      title={entry.group === "Questions" ? `${agent.name} needs your answer` : entry.subject}
      label={reasons[entry.group]}
      context={entry.group === "Questions" ? undefined : agent.name}
      onBack={onBack}
    >
      <AttentionEntryBody entry={entry} />
      <div className="flex flex-wrap gap-2">
        {place?.access === "visible" && (
          <Button variant="outline" size="sm" asChild>
            <Link
              {...messageLink(
                organizationId,
                place.conversationId,
                place.anchorMessageId ?? undefined,
              )}
            >
              Open conversation <ArrowUpRight aria-hidden="true" />
            </Link>
          </Button>
        )}
        <Button variant="ghost" size="sm" asChild>
          <Link {...agentLink(organizationId, agent.id, { view: "work" })}>
            Agent work <ArrowUpRight aria-hidden="true" />
          </Link>
        </Button>
      </div>
    </InboxDetail>
  );
}

function InboxDetail({
  title,
  label,
  context,
  onBack,
  children,
}: {
  title: string;
  label: string;
  context?: ReactNode;
  onBack: () => void;
  children: ReactNode;
}) {
  return (
    <section aria-label="Inbox detail" className="flex min-h-0 min-w-0 flex-1 flex-col">
      <PageHeader
        variant="pane"
        title={label}
        leading={
          <IconAction label="Back to inbox" onClick={onBack}>
            <ArrowLeft aria-hidden="true" />
          </IconAction>
        }
      />
      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-6 md:px-8">
        <div className="mx-auto grid w-full max-w-2xl content-start gap-6">
          <div className="space-y-2">
            <Heading level={2} variant="record">
              {title}
            </Heading>
            {context && <div className="text-xs text-muted-foreground">{context}</div>}
          </div>
          {children}
        </div>
      </div>
    </section>
  );
}
