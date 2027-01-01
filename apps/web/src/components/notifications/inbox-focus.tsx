import { permissionLabels, permissionVerbs } from "@substrate/contracts/access/levels";
import type { AccessDecision } from "@substrate/contracts/attention";
import type { NotificationGroupKey } from "@substrate/contracts/context/notification-groups";

import { Link } from "@tanstack/react-router";

import type { ReactNode } from "react";

import {
  focusItemId,
  navigateInboxRows,
  type FocusAccessRequest,
  type FocusInvitation,
  type FocusItem,
  type FocusRoutine,
  type FocusWork,
  type Notification,
} from "./inbox-model";
import { InboxLinkButton, InboxSectionFrame } from "./inbox-shell";
import { InboxUpdateRow } from "./inbox-updates";
import { AttentionEntryBody } from "@/components/agent-work/attention/attention-entry-body";
import { Routines } from "@/components/agent-work/routines/routines";
import { IconAction } from "@/components/feedback/actions/icon-action";
import { PendingButton } from "@/components/feedback/actions/pending-button";
import { ContentNotice } from "@/components/feedback/content-notice";
import { PageBody } from "@/components/layout/page-layout";
import { PageHeader } from "@/components/layout/page-layout/page-header";
import { RecordSection } from "@/components/layout/record-section";
import { useTaskPreviewFields } from "@/components/tasks/task-preview-fields";
import { DueDate } from "@/components/time/due-date";
import { Timestamp } from "@/components/time/timestamp";
import { Button } from "@/components/ui/button";
import { Heading } from "@/components/ui/heading";
import { Item, ItemContent, ItemDescription, ItemMedia, ItemTitle } from "@/components/ui/item";
import { Pressable } from "@/components/ui/pressable";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { attentionAgent, type AttentionEntry } from "@/lib/agent-work/attention/inbox";
import { agentLink, messageLink, recordLink } from "@/lib/navigation/record-links";
import { useTaskUpdate } from "@/queries/tasks/mutations";
import { cn } from "cn";
import {
  ArrowLeft,
  Check,
  CheckCheck,
  Hand,
  ListTodo,
  type LucideIcon,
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
const groupIcons = { Questions: MessageCircle, Approvals: Hand, Recovery: RotateCcw };
const invitationLabels = {
  sharing: { subject: "Connect", context: "Sharing request" },
  workspace: { subject: "Join", context: "Workspace invitation" },
};

function FocusSection({
  title,
  count,
  listLabel,
  actions,
  children,
}: {
  title: string;
  count: number;
  listLabel: string;
  actions?: ReactNode;
  children: ReactNode;
}) {
  if (!count) return null;
  return (
    <RecordSection title={title} count={count} actions={actions}>
      <ul aria-label={listLabel} className="grid gap-px" onKeyDown={navigateInboxRows}>
        {children}
      </ul>
    </RecordSection>
  );
}

type FocusProps = {
  entries: AttentionEntry[];
  routines: FocusRoutine[];
  messages: (Notification & { id: NotificationGroupKey })[];
  work: FocusWork[];
  invitations: FocusInvitation[];
  accessRequests: FocusAccessRequest[];
  today: string;
  selectedId?: string;
  onSelect: (item: FocusItem) => void;
  messagePending: boolean;
  onOpenMessage: (id: NotificationGroupKey) => void;
  onReadMessage: (id: NotificationGroupKey, read: boolean) => void;
  loading: boolean;
  error: boolean;
  onRetry: () => void;
};

export function InboxFocus({
  entries,
  routines,
  messages,
  work,
  invitations,
  accessRequests,
  today,
  selectedId,
  onSelect,
  messagePending,
  onOpenMessage,
  onReadMessage,
  loading,
  error,
  onRetry,
}: FocusProps) {
  const { organizationId } = useWorkspaceScope();
  const display = useTaskPreviewFields(work.length > 0);
  const records = display.dueDate ? work : work.toSorted((a, b) => a.title.localeCompare(b.title));
  const decisions = entries.length + routines.length + accessRequests.length;
  const empty = !decisions && !messages.length && !work.length && !invitations.length;
  const row = (item: FocusItem, Icon: LucideIcon, subject: string, context: ReactNode) => {
    const id = focusItemId(item);
    const selected = selectedId === id;
    return (
      <li key={id} className={cn("relative min-w-0 rounded-lg", selected && "bg-row-selected")}>
        <Item size="xs">
          <ItemMedia>
            <Icon aria-hidden="true" className="size-4 text-muted-foreground" />
          </ItemMedia>
          <ItemContent>
            <div className="flex min-w-0">
              <ItemTitle>
                <span className="grid min-w-0 grid-cols-1">
                  <Pressable
                    data-inbox-row
                    focus="stretched"
                    onClick={() => onSelect(item)}
                    aria-pressed={selected}
                  >
                    <span className="block truncate text-left">{subject}</span>
                  </Pressable>
                </span>
              </ItemTitle>
            </div>
            <ItemDescription>{context}</ItemDescription>
          </ItemContent>
        </Item>
      </li>
    );
  };
  return (
    <InboxSectionFrame
      width="reading"
      loading={loading}
      loadingLabel="Loading your next actions"
      failed={empty && error}
      errorTitle="Couldn't load your focus"
      stale={error ? "Some actions may be missing or out of date." : undefined}
      onRetry={onRetry}
      empty={empty}
      emptyState={<ContentNotice icon={CheckCheck} title="Nothing needs your action" />}
    >
      <FocusSection title="Needs your decision" count={decisions} listLabel="Pending decisions">
        {entries.map((entry) =>
          row(
            { kind: "decision", entry },
            groupIcons[entry.group],
            entry.subject,
            `${attentionAgent(entry).name} · ${reasons[entry.group]}`,
          ),
        )}
        {routines.map((routine) =>
          row(
            { kind: "routine", routine },
            Repeat,
            routine.name,
            `${routine.agent.name} · Routine approval needed`,
          ),
        )}
        {accessRequests.map((request) =>
          row(
            { kind: "access", request },
            Hand,
            request.title,
            `${request.requesterName} · Access request · ${permissionLabels[request.level]}`,
          ),
        )}
      </FocusSection>
      <FocusSection title="Messages for you" count={messages.length} listLabel="Messages for you">
        {messages.map((message) => (
          <InboxUpdateRow
            key={message.id}
            item={message}
            pending={messagePending}
            onOpen={() => onOpenMessage(message.id)}
            onRead={(read) => onReadMessage(message.id, read)}
          />
        ))}
      </FocusSection>
      <FocusSection
        title={display.dueDate ? "Due & overdue" : "Tasks"}
        count={work.length}
        listLabel="Work needing attention"
        actions={
          <Button variant="ghost" size="xs" asChild>
            <Link to="/tasks" search={{ workspaceId: organizationId }}>
              All tasks
            </Link>
          </Button>
        }
      >
        {records.map((record) =>
          row(
            { kind: "work", work: record },
            ListTodo,
            record.title,
            <>
              {display.project && record.context}
              {display.project && display.dueDate && " · "}
              {display.dueDate &&
                (record.dueDate === today ? (
                  "Due today"
                ) : (
                  <>
                    Overdue · <DueDate value={record.dueDate} />
                  </>
                ))}
            </>,
          ),
        )}
      </FocusSection>
      <FocusSection title="Invitations" count={invitations.length} listLabel="Invitations">
        {invitations.map((invitation) => {
          const label = invitationLabels[invitation.kind];
          return row(
            { kind: "invitation", invitation },
            Mail,
            `${label.subject} ${invitation.organizationName}`,
            label.context,
          );
        })}
      </FocusSection>
    </InboxSectionFrame>
  );
}

export function FocusCompletion({
  work,
  onCompleted,
  variant,
}: {
  work: Pick<FocusWork, "entityId" | "location" | "completion">;
  onCompleted: () => void;
  variant?: "outline";
}) {
  const { organizationId } = useWorkspaceScope();
  const complete = useTaskUpdate(organizationId, work.location, {
    errorMessage: "Couldn’t complete the task.",
  });
  if (!work.completion) return null;
  const patch = { taskEntityId: work.entityId, ...work.completion };
  return (
    <PendingButton
      size="sm"
      variant={variant}
      pending={complete.isPending}
      onClick={() => complete.mutate(patch, { onSuccess: onCompleted })}
    >
      <Check aria-hidden="true" />
      Complete
    </PendingButton>
  );
}

type FocusDetailProps = {
  item: FocusItem;
  onCompleted?: () => void;
  onBack: () => void;
  decidingAccess: boolean;
  onAccessDecision: (id: string, decision: AccessDecision) => void;
};

type DetailSpec = { title?: string; label: string; context?: ReactNode; body: ReactNode };

function decisionDetail(entry: AttentionEntry, organizationId: string): DetailSpec {
  const agent = attentionAgent(entry);
  const place = entry.kind === "request" ? entry.request.place : undefined;
  return {
    title: entry.group === "Questions" ? `${agent.name} needs your answer` : entry.subject,
    label: reasons[entry.group],
    context: entry.group === "Questions" ? undefined : agent.name,
    body: (
      <>
        <AttentionEntryBody entry={entry} />
        <div className="flex flex-wrap gap-2">
          {place?.access === "visible" && (
            <InboxLinkButton
              link={messageLink(
                organizationId,
                place.conversationId,
                place.anchorMessageId ?? undefined,
              )}
              label="Open conversation"
            />
          )}
          <InboxLinkButton
            link={agentLink(organizationId, agent.id, { view: "work" })}
            label="Agent work"
            variant="ghost"
          />
        </div>
      </>
    ),
  };
}

function workDetail(
  work: FocusWork,
  organizationId: string,
  display: ReturnType<typeof useTaskPreviewFields>,
  onCompleted: FocusDetailProps["onCompleted"],
): DetailSpec {
  return {
    title: work.title,
    label: display.assignee ? "Assigned to you" : "Task",
    context: display.project && work.context,
    body: (
      <>
        {display.dueDate && (
          <p className="text-sm text-muted-foreground">
            Due <DueDate value={work.dueDate} />
          </p>
        )}
        <div className="flex flex-wrap gap-2">
          {display.status && onCompleted && (
            <FocusCompletion work={work} onCompleted={onCompleted} />
          )}
          <InboxLinkButton
            link={recordLink(organizationId, {
              entityType: work.entityType,
              entityId: work.entityId,
              location: work.location,
            })}
            label="Open task"
          />
        </div>
      </>
    ),
  };
}

export function FocusDetail({
  item,
  onCompleted,
  onBack,
  decidingAccess,
  onAccessDecision,
}: FocusDetailProps) {
  const { organizationId } = useWorkspaceScope();
  const display = useTaskPreviewFields(item.kind === "work");
  let spec: DetailSpec;
  if (item.kind === "access") {
    const { request } = item;
    spec = {
      title: request.title,
      label: "Access request",
      context: request.requesterName,
      body: (
        <>
          <p className="text-sm">
            Allow {request.requesterName} to {permissionVerbs[request.level]} this resource? Their
            agents will use the same access.
          </p>
          <p className="text-sm whitespace-pre-wrap text-muted-foreground">{request.reason}</p>
          <div className="flex flex-wrap gap-2">
            <PendingButton
              size="sm"
              pending={decidingAccess}
              onClick={() => onAccessDecision(request.id, "approve")}
            >
              Approve access
            </PendingButton>
            <Button
              variant="outline"
              size="sm"
              disabled={decidingAccess}
              onClick={() => onAccessDecision(request.id, "deny")}
            >
              Deny access
            </Button>
          </div>
        </>
      ),
    };
  } else if (item.kind === "work") {
    spec = workDetail(item.work, organizationId, display, onCompleted);
  } else if (item.kind === "routine") {
    const { routine } = item;
    spec = {
      label: "Routine approval needed",
      context: routine.agent.name,
      body: (
        <Routines agentId={routine.agent.id} name={routine.agent.name} selectedId={routine.id} />
      ),
    };
  } else if (item.kind === "invitation") {
    const { invitation } = item;
    const label = invitationLabels[invitation.kind];
    const link =
      invitation.kind === "sharing"
        ? { to: "/accept-sharing/$invitationId" as const, params: { invitationId: invitation.id } }
        : {
            to: "/accept-invitation/$invitationId" as const,
            params: { invitationId: invitation.id },
          };
    spec = {
      title: `${label.subject} ${invitation.organizationName}`,
      label: label.context,
      body: (
        <>
          <p className="text-sm text-muted-foreground">
            Expires <Timestamp value={invitation.expiresAt} format="relative" />
          </p>
          <div className="flex justify-self-start">
            <InboxLinkButton link={link} label="Review invitation" />
          </div>
        </>
      ),
    };
  } else {
    spec = decisionDetail(item.entry, organizationId);
  }
  return (
    <section aria-label="Inbox detail" className="flex min-h-0 min-w-0 flex-1 flex-col">
      <PageHeader
        variant="pane"
        title={spec.label}
        leading={
          <IconAction label="Back to inbox" onClick={onBack}>
            <ArrowLeft aria-hidden="true" />
          </IconAction>
        }
      />
      <PageBody width="reading">
        <div className="space-y-2">
          {spec.title && (
            <Heading level={2} variant="record">
              {spec.title}
            </Heading>
          )}
          {spec.context && <div className="text-xs text-muted-foreground">{spec.context}</div>}
        </div>
        {spec.body}
      </PageBody>
    </section>
  );
}
