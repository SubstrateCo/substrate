import { Link } from "@tanstack/react-router";

import type { ReactNode } from "react";

import { navigateInboxRows, type FocusItem, type FocusTask } from "./inbox-model";
import { AttentionEntryBody } from "@/components/agent-work/attention/attention-entry-body";
import { IconAction } from "@/components/feedback/actions/icon-action";
import { ContentNotice } from "@/components/feedback/content-notice";
import { ErrorState } from "@/components/feedback/states/error-state";
import { LoadingState } from "@/components/feedback/states/loading-state";
import { StaleNotice } from "@/components/feedback/states/stale-notice";
import { PageHeader } from "@/components/layout/page-header";
import { RecordSection } from "@/components/layout/record-section";
import { DueDate } from "@/components/time/due-date";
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
  CheckCheck,
  Hand,
  ListTodo,
  MessageCircle,
  RotateCcw,
} from "lucide-react";

const reasons = {
  Questions: "Answer needed",
  Approvals: "Approval needed",
  Recovery: "Recovery needed",
};
const icons = { Questions: MessageCircle, Approvals: Hand, Recovery: RotateCcw };

export function InboxFocus({
  entries,
  tasks,
  today,
  selectedId,
  onSelect,
  loading,
  error,
  onRetry,
  hasMore,
  organizationId,
}: {
  entries: AttentionEntry[];
  tasks: FocusTask[];
  today: string;
  selectedId?: string;
  onSelect: (item: FocusItem) => void;
  loading: boolean;
  error: boolean;
  onRetry: () => void;
  hasMore: boolean;
  organizationId: string;
}) {
  if (loading) return <LoadingState label="Loading your next actions" variant="compact" />;
  const empty = !entries.length && !tasks.length;
  if (empty && error) return <ErrorState title="Couldn’t load your focus" onRetry={onRetry} />;
  return (
    <div className="mx-auto grid w-full max-w-3xl content-start gap-6">
      {error && (
        <StaleNotice title="Some actions may be missing or out of date." onRetry={onRetry} />
      )}
      {empty ? (
        <ContentNotice
          icon={CheckCheck}
          title="Nothing needs your action"
          description="Pending decisions and tasks due today appear here. New messages stay in Updates."
        />
      ) : (
        <>
          {entries.length > 0 && (
            <RecordSection title="Needs your decision" count={entries.length}>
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
              </ul>
            </RecordSection>
          )}
          {tasks.length > 0 && (
            <RecordSection
              title="Due & overdue"
              count={hasMore ? `${tasks.length}+` : tasks.length}
              actions={
                <Button variant="ghost" size="xs" asChild>
                  <Link to="/tasks" search={{ workspaceId: organizationId }}>
                    All tasks
                  </Link>
                </Button>
              }
            >
              <ul
                aria-label="Tasks needing attention"
                className="grid gap-px"
                onKeyDown={navigateInboxRows}
              >
                {tasks.map((task) => (
                  <FocusRow
                    key={task.entityId}
                    subject={task.title}
                    context={
                      <>
                        {task.projectName} ·{" "}
                        {task.dueDate === today ? (
                          "Due today"
                        ) : (
                          <>
                            Overdue · <DueDate value={task.dueDate} />
                          </>
                        )}
                      </>
                    }
                    icon={<ListTodo aria-hidden="true" className="size-4 text-muted-foreground" />}
                    selected={selectedId === `task:${task.entityId}`}
                    onSelect={() => onSelect({ kind: "task", task })}
                  />
                ))}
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
  onBack,
}: {
  item: FocusItem;
  organizationId: string;
  onBack: () => void;
}) {
  if (item.kind === "task") {
    const task = item.task;
    return (
      <InboxDetail
        title={task.title}
        label="Assigned to you"
        context={task.projectName}
        onBack={onBack}
      >
        <p className="text-sm text-muted-foreground">
          Due <DueDate value={task.dueDate} />
        </p>
        <Button variant="outline" size="sm" className="justify-self-start" asChild>
          <Link
            {...recordLink(organizationId, {
              entityType: "task",
              entityId: task.entityId,
              location: task.projectEntityId,
            })}
          >
            Open task <ArrowUpRight aria-hidden="true" />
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
