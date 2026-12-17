import type { MemoryEntry, MemoryScope } from "@substrate/contracts/agent-work";

import { revalidateLogic, useForm } from "@tanstack/react-form";
import { useQuery } from "@tanstack/react-query";

import { useId, useRef } from "react";

import { ContentNotice } from "@/components/feedback/content-notice";
import { ConfirmDialog } from "@/components/feedback/dialogs/confirm-dialog";
import { FormDialog } from "@/components/feedback/dialogs/form-dialog";
import { useStateDialog } from "@/components/feedback/dialogs/use-state-dialog";
import { ErrorState } from "@/components/feedback/states/error-state";
import { FormTextField } from "@/components/forms/form-text-field";
import { RowAction, RowActions } from "@/components/layout/actions/row-actions";
import { SettingsSection } from "@/components/layout/settings-section";
import { Timestamp } from "@/components/time/timestamp";
import { Item, ItemActions, ItemContent } from "@/components/ui/item";
import { Skeleton } from "@/components/ui/skeleton";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { memoryInScope, memoryEditError, memoryTextLimit } from "@/lib/agent-work/memory";
import { homedAgentsOptions, localWorkEnabled } from "@/queries/agent-work/bridge/local";
import { memoryOptions, useMemoryActions } from "@/queries/agent-work/bridge/memory";
import { Brain, Laptop, Pencil, Trash2 } from "lucide-react";

const groupDescriptions: Record<MemoryEntry["scope"]["kind"], string> = {
  profile: "Lasting rules for how you want things done.",
  notes: "Working state for ongoing work. Each note expires.",
  subscription: "What it learned while it watched this subscription.",
  routine: "What it learned while it ran this routine.",
};
const scopeTitles: Record<MemoryEntry["scope"]["kind"], string> = {
  profile: "Profile",
  notes: "Notes",
  routine: "Memory",
  subscription: "Memory",
};

function MemoryLoading() {
  return (
    <div role="status" aria-label="Loading memory" className="grid gap-4">
      <div className="h-20 w-full">
        <Skeleton />
      </div>
      <div className="h-20 w-full">
        <Skeleton />
      </div>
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
  scope,
}: {
  agentId: string;
  homeDevice: { name: string; current: boolean } | null;
  scope: MemoryScope;
}) {
  const { userId, organizationId } = useWorkspaceScope();
  const homed = useQuery(homedAgentsOptions(userId, organizationId));
  const available =
    localWorkEnabled(userId) && !!homed.data?.some((agent) => agent.userAgentId === agentId);
  const memory = useQuery({
    ...memoryOptions(userId, organizationId, agentId),
    enabled: available,
  });
  const actions = useMemoryActions(userId, organizationId, agentId);
  const region = useRef<HTMLDivElement>(null);
  const editor = useStateDialog<MemoryEntry>(region);
  const deletion = useStateDialog<MemoryEntry>(region);
  const entries = available ? (memory.data ?? []) : [];
  const editing = entries.find((entry) => entry.id === editor.value?.id);
  const device = homeDevice?.name;
  const loaded = available && !!memory.data;
  const error = homed.error ?? (available ? memory.error : null);
  const scoped = memoryInScope(entries, scope);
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
        <SettingsSection
          title={scopeTitles[scope.kind]}
          description={groupDescriptions[scope.kind]}
        >
          <ContentNotice
            variant="compact"
            icon={Laptop}
            title={
              device ? `Memory is stored on ${device}` : "Memory is stored on its home desktop"
            }
            description={
              device
                ? `Open Substrate on ${device} to see and edit its memory.`
                : "Open the desktop app that runs this agent to see and edit its memory."
            }
          />
        </SettingsSection>
      );
    if (scoped.length === 0)
      return (
        <SettingsSection
          title={scopeTitles[scope.kind]}
          description={groupDescriptions[scope.kind]}
        >
          <ContentNotice
            variant="compact"
            icon={Brain}
            title={scope.kind === "notes" ? "No notes yet" : "No memory yet"}
          />
        </SettingsSection>
      );
    return (
      <SettingsSection title={scopeTitles[scope.kind]} description={groupDescriptions[scope.kind]}>
        <ul aria-label={scopeTitles[scope.kind]} className="min-w-0 divide-y">
          {scoped.map((entry) => (
            <Item key={entry.id} asChild alignment="start">
              <li className="group/row">
                <ItemContent>
                  <p className="text-sm/relaxed wrap-anywhere whitespace-pre-wrap">{entry.text}</p>
                  {entry.expiresAt && (
                    <p className="mt-1 text-xs text-muted-foreground">
                      Expires <Timestamp value={entry.expiresAt} format="datetime" />
                    </p>
                  )}
                </ItemContent>
                <ItemActions>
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
      </SettingsSection>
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
