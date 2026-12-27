import type { InboxItem, InboxPage } from "@substrate/contracts/inbox-zero";

import { useState } from "react";

import { FocusCompletion } from "./inbox-focus";
import { navigateInboxRows } from "./inbox-model";
import { InboxSectionFrame } from "./inbox-shell";
import { Pager } from "@/components/data-table/pagination/table-pagination";
import { useInfinitePager } from "@/components/data-table/pagination/use-cursor-pages";
import { PendingButton } from "@/components/feedback/actions/pending-button";
import { ContentNotice } from "@/components/feedback/content-notice";
import { ConfirmDialog } from "@/components/feedback/dialogs/confirm-dialog";
import { RecordSection } from "@/components/layout/record-section";
import { IntentLink } from "@/components/links/intent-link";
import { TaskStatusIcon } from "@/components/tasks/task-cues/task-status-icon";
import { useTaskPreviewFields } from "@/components/tasks/task-preview-fields";
import { DueDate } from "@/components/time/due-date";
import { Timestamp } from "@/components/time/timestamp";
import { Item, ItemActions, ItemContent, ItemDescription, ItemMedia } from "@/components/ui/item";
import { Pressable } from "@/components/ui/pressable";
import { useOrganizationApps } from "@/components/workspace/apps/organization-apps-context";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { messageLink, recordLink } from "@/lib/navigation/record-links";
import { resourceState } from "@/lib/resource-state";
import { useInboxZero } from "@/queries/inbox-zero";
import { useMessageMutations } from "@/queries/messaging/messages/mutations";
import { CheckCheck, CircleCheck, ListTodo, MessagesSquare } from "lucide-react";

type InboxQuery = ReturnType<typeof useInboxZero>;

export function InboxZero({ query }: { query: InboxQuery }) {
  const state = resourceState(query);
  const paging = useInfinitePager({ ...query, data: state.data });
  const page = state.data?.pages[paging.pageIndex];
  const pager = paging.pager("Inbox Zero");
  return (
    <InboxSectionFrame
      width="reading"
      loading={query.isPending}
      loadingLabel="Loading Inbox Zero"
      failed={state.status === "unavailable" || state.status === "error"}
      stale={
        state.status === "stale"
          ? "Couldn’t refresh Inbox Zero. This queue may be out of date."
          : undefined
      }
      errorTitle="Couldn't load Inbox Zero"
      onRetry={() => void query.refetch()}
      empty={!page}
      emptyState={<ContentNotice icon={CheckCheck} title="Your queue is clear" />}
      footer={pager && <Pager {...pager} />}
    >
      {page && <InboxZeroPage page={page} onChanged={() => void query.refetch()} />}
    </InboxSectionFrame>
  );
}

export function InboxZeroPage({ page, onChanged }: { page: InboxPage; onChanged: () => void }) {
  const apps = useOrganizationApps();
  const sources = page.config.sources.filter(
    (source) => source.enabled && (source.kind !== "tasks" || apps.enabled("tasks")),
  );
  if (!sources.length) {
    return (
      <ContentNotice
        icon={CheckCheck}
        title="Make this queue your own"
        description="Configure task and channel sources to see what is still open."
      />
    );
  }
  return (
    <section
      aria-label="Inbox Zero sources"
      className="grid min-w-0 gap-6"
      onKeyDown={navigateInboxRows}
    >
      {sources.map((source) => {
        const items = page.items.filter((item) => item.sourceId === source.id);
        const count = page.counts[source.id] ?? 0;
        let content;
        if (count === 0) {
          content = (
            <div className="flex items-center gap-2 text-sm text-muted-foreground">
              <CheckCheck aria-hidden="true" className="size-4 shrink-0" />
              <span>Clear</span>
            </div>
          );
        } else if (items.length) {
          content = (
            <ul aria-label={source.name} className="grid min-w-0 gap-px">
              {items.map((item) => (
                <InboxZeroRow
                  key={item.kind === "task" ? item.entityId : item.messageId}
                  item={item}
                  onChanged={onChanged}
                />
              ))}
            </ul>
          );
        } else {
          content = (
            <p className="text-xs text-muted-foreground">Open items are on another page.</p>
          );
        }
        return (
          <RecordSection key={source.id} title={source.name} count={count}>
            {content}
          </RecordSection>
        );
      })}
    </section>
  );
}

function InboxZeroRow({ item, onChanged }: { item: InboxItem; onChanged: () => void }) {
  const { organizationId } = useWorkspaceScope();
  const display = useTaskPreviewFields();
  const task = item.kind === "task" ? item : undefined;
  let media = <MessagesSquare aria-hidden="true" className="size-4 text-muted-foreground" />;
  if (task) {
    media = display.status ? (
      <TaskStatusIcon status={task.status} />
    ) : (
      <ListTodo aria-hidden="true" className="size-4 text-muted-foreground" />
    );
  }
  const link =
    item.kind === "task"
      ? recordLink(organizationId, {
          entityType: "task",
          entityId: item.entityId,
          location: item.projectId,
        })
      : messageLink(organizationId, item.conversationId, item.messageId, undefined, "auto");
  return (
    <li className="relative min-w-0 rounded-lg hover:bg-row-hover">
      <Item size="xs" wrap="never">
        <ItemMedia>{media}</ItemMedia>
        <ItemContent>
          <div className="min-w-0 text-sm leading-snug font-medium">
            <Pressable asChild focus="stretched">
              <IntentLink
                {...link}
                data-inbox-row
                intent={task ? { organizationId, kind: "record", id: task.entityId } : undefined}
              >
                <span className="line-clamp-3 wrap-anywhere">
                  {item.kind === "task" ? item.title : item.excerpt || "Open thread"}
                </span>
              </IntentLink>
            </Pressable>
          </div>
          <ItemDescription>
            {item.kind === "task" ? (
              <>
                {display.project && item.projectName}
                {display.project && display.dueDate && " · "}
                {display.dueDate && <DueDate value={item.dueDate} empty="No due date" />}
              </>
            ) : (
              <>
                {item.authorName} · <Timestamp value={item.createdAt} format="relative" />
              </>
            )}
          </ItemDescription>
        </ItemContent>
        <div className="relative z-10 shrink-0">
          <ItemActions>
            {item.kind === "task" ? (
              item.completion && (
                <FocusCompletion
                  variant="outline"
                  work={{
                    entityId: item.entityId,
                    location: item.projectId,
                    completion: item.completion,
                  }}
                  onCompleted={onChanged}
                />
              )
            ) : (
              <SettleThread item={item} onChanged={onChanged} />
            )}
          </ItemActions>
        </div>
      </Item>
    </li>
  );
}

function SettleThread({
  item,
  onChanged,
}: {
  item: Extract<InboxItem, { kind: "thread" }>;
  onChanged: () => void;
}) {
  const { organizationId } = useWorkspaceScope();
  const { settle } = useMessageMutations(organizationId, item.conversationId, item.messageId);
  const [confirm, setConfirm] = useState(false);
  return (
    <>
      <PendingButton
        size="sm"
        variant="outline"
        pending={settle.isPending}
        onClick={() => setConfirm(true)}
      >
        <CircleCheck aria-hidden="true" />
        Settle
      </PendingButton>
      {confirm && (
        <ConfirmDialog
          title="Settle this thread?"
          description="This settles the thread for everyone and can complete work that uses it as the main discussion. New replies keep the thread settled."
          confirmLabel="Settle thread"
          pending={settle.isPending}
          error={settle.error}
          onClose={() => setConfirm(false)}
          onConfirm={() =>
            settle.mutate(true, {
              onSuccess: () => {
                setConfirm(false);
                onChanged();
              },
            })
          }
        />
      )}
    </>
  );
}
