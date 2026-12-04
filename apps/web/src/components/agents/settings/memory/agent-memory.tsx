import type { MemoryEntry } from "@substrate/contracts/agent-work";

import { revalidateLogic, useForm } from "@tanstack/react-form";
import { useQuery } from "@tanstack/react-query";

import { useId, useRef } from "react";

import { Tag } from "@/components/feedback/badges/tag";
import { ContentNotice } from "@/components/feedback/content-notice";
import { ConfirmDialog } from "@/components/feedback/dialogs/confirm-dialog";
import { FormDialog } from "@/components/feedback/dialogs/form-dialog";
import { useStateDialog } from "@/components/feedback/dialogs/use-state-dialog";
import { ErrorState } from "@/components/feedback/states/error-state";
import { StaleNotice } from "@/components/feedback/states/stale-notice";
import { FormTextField } from "@/components/forms/form-text-field";
import { RowAction, RowActions } from "@/components/layout/actions/row-actions";
import { GroupTitle } from "@/components/layout/settings-section";
import { Timestamp } from "@/components/time/timestamp";
import { Item, ItemActions, ItemContent } from "@/components/ui/item";
import { Skeleton } from "@/components/ui/skeleton";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { groupMemories, memoryEditError, memoryTextLimit } from "@/lib/agent-work/memory";
import { homedAgentsOptions, localWorkEnabled } from "@/queries/agent-work/bridge/local";
import { memoryOptions, useMemoryActions } from "@/queries/agent-work/bridge/memory";
import { routinesOptions, subscriptionsOptions } from "@/queries/agent-work/server";
import { Brain, Laptop, LockKeyhole, Pencil, Trash2 } from "lucide-react";

export function MemoryLoading() {
  return (
    <div role="status" aria-label="Loading memory" className="grid gap-4">
      <Skeleton className="h-20 w-full" />
      <Skeleton className="h-20 w-full" />
    </div>
  );
}

function MemoryEditor({
  entry,
  entries,
  pending,
  error,
  onSave,
  onClose,
  onRestoreFocus,
}: {
  entry: MemoryEntry;
  entries: readonly MemoryEntry[];
  pending: boolean;
  error: Error | null;
  onSave: (text: string) => void;
  onClose: () => void;
  onRestoreFocus: () => void;
}) {
  const id = useId();
  const form = useForm({
    defaultValues: { text: entry.text },
    validationLogic: revalidateLogic({ mode: "submit", modeAfterSubmission: "change" }),
    validators: {
      onDynamic: ({ value }) => {
        const message = memoryEditError(entry, value.text, entries);
        return message ? { fields: { text: { message } } } : undefined;
      },
    },
    onSubmit: ({ value }) => onSave(value.text.trim()),
  });
  return (
    <FormDialog
      title="Edit memory"
      description="This changes what the agent remembers. Its scope and expiry stay the same."
      saveLabel="Save"
      pending={pending}
      error={error}
      errorDescription="We couldn't save this memory. Try again."
      onClose={onClose}
      onRestoreFocus={onRestoreFocus}
      onSubmit={() => void form.handleSubmit()}
    >
      <form.Field name="text">
        {(field) => (
          <FormTextField
            field={field}
            id={id}
            label="Memory"
            multiline
            rows={6}
            maxLength={memoryTextLimit(entry.scope)}
          />
        )}
      </form.Field>
    </FormDialog>
  );
}

export function AgentMemory({
  agentId,
  homeDevice,
}: {
  agentId: string;
  homeDevice: { name: string; current: boolean } | null;
}) {
  const { userId, organizationId } = useWorkspaceScope();
  const homed = useQuery(homedAgentsOptions(userId, organizationId));
  const available =
    localWorkEnabled(userId) && !!homed.data?.some((agent) => agent.userAgentId === agentId);
  const memory = useQuery({
    ...memoryOptions(userId, organizationId, agentId),
    enabled: available,
  });
  const subscriptions = useQuery(subscriptionsOptions(userId, organizationId, agentId));
  const routines = useQuery(routinesOptions(userId, organizationId, agentId));
  const actions = useMemoryActions(userId, organizationId, agentId);
  const region = useRef<HTMLDivElement>(null);
  const editor = useStateDialog<MemoryEntry>(region);
  const deletion = useStateDialog<MemoryEntry>(region);
  const entries = available ? (memory.data ?? []) : [];
  const editing = entries.find((entry) => entry.id === editor.value?.id);
  const device = homeDevice?.name;
  const loaded = available && !!memory.data;
  const error = homed.error ?? (available ? memory.error : null);
  const groups = groupMemories(entries, subscriptions.data ?? [], routines.data ?? []);
  const onRetry = () => {
    void homed.refetch();
    if (available) void memory.refetch();
  };
  function memoryList() {
    const loading =
      (localWorkEnabled(userId) && homed.isPending) || (available && memory.isPending);
    if (loading && !loaded) return <MemoryLoading />;
    if (error && !loaded)
      return <ErrorState variant="compact" title="Couldn't load memory" onRetry={onRetry} />;
    if (!available)
      return (
        <ContentNotice
          variant="compact"
          icon={Laptop}
          title={device ? `Memory is stored on ${device}` : "Memory is stored on its home desktop"}
          description={
            device
              ? `Open Substrate on ${device} to see and edit its memory.`
              : "Open the desktop app that runs this agent to see and edit its memory."
          }
        />
      );
    return (
      <div className="grid min-w-0 gap-6">
        {error && <StaleNotice title="Couldn't refresh memory" onRetry={onRetry} />}
        {groups.length === 0 ? (
          <ContentNotice
            variant="compact"
            icon={Brain}
            title="No memory yet"
            description="What this agent learns about you and its work will appear here."
          />
        ) : (
          groups.map((group) => (
            <section key={group.key} aria-label={group.title} className="grid min-w-0 gap-2">
              <GroupTitle title={group.title} />
              <ul className="divide-y">
                {group.entries.map((entry) => (
                  <Item key={entry.id} asChild className="group/row">
                    <li>
                      <ItemContent>
                        <p className="text-sm wrap-anywhere whitespace-pre-wrap">{entry.text}</p>
                        {entry.originPrivate && (
                          <div className="grid gap-1">
                            <Tag
                              size="sm"
                              icon={<LockKeyhole aria-hidden="true" />}
                              className="w-fit"
                            >
                              Private
                            </Tag>
                            <p className="text-xs text-muted-foreground">
                              Uses private context. The agent does not quote it where other people
                              can read.
                            </p>
                          </div>
                        )}
                        {entry.expiresAt && (
                          <p className="text-xs text-muted-foreground">
                            Expires <Timestamp value={entry.expiresAt} format="datetime" />
                          </p>
                        )}
                      </ItemContent>
                      <ItemActions className="self-start">
                        <RowActions label="Memory actions">
                          <RowAction label="Edit memory" onClick={() => editor.open(entry)}>
                            <Pencil />
                          </RowAction>
                          <RowAction
                            label="Delete memory"
                            destructive
                            onClick={() => deletion.open(entry)}
                          >
                            <Trash2 />
                          </RowAction>
                        </RowActions>
                      </ItemActions>
                    </li>
                  </Item>
                ))}
              </ul>
            </section>
          ))
        )}
      </div>
    );
  }
  return (
    <div ref={region} tabIndex={-1} className="outline-none">
      {memoryList()}
      {available && editing && (
        <MemoryEditor
          key={editing.id}
          entry={editing}
          entries={entries}
          pending={actions.update.isPending}
          error={actions.update.error}
          onRestoreFocus={editor.restoreFocus}
          onClose={() => {
            editor.close();
            actions.update.reset();
          }}
          onSave={(text) =>
            actions.update.mutate({ id: editing.id, text }, { onSuccess: editor.close })
          }
        />
      )}
      {available && deletion.value && (
        <ConfirmDialog
          title="Delete memory?"
          description="The agent will no longer remember this entry. You can't undo this."
          confirmLabel="Delete memory"
          destructive
          pending={actions.remove.isPending}
          error={actions.remove.error}
          errorDescription="We couldn't delete this memory. Try again."
          onRestoreFocus={deletion.restoreFocus}
          onConfirm={() => actions.remove.mutate(deletion.value!.id, { onSuccess: deletion.close })}
          onClose={() => {
            deletion.close();
            actions.remove.reset();
          }}
        />
      )}
    </div>
  );
}
