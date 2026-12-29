import type { MemoryEntry, MemoryScope } from "@substrate/contracts/agent-work";

import { revalidateLogic, useForm } from "@tanstack/react-form";
import { useQuery } from "@tanstack/react-query";

import { useId, useRef } from "react";

import { DesktopResourceBoundary } from "@/components/agents/device/configuration-page";
import { ContentNotice } from "@/components/feedback/content-notice";
import { ConfirmDialog } from "@/components/feedback/dialogs/confirm-dialog";
import { FormDialog } from "@/components/feedback/dialogs/form-dialog";
import { useStateDialog } from "@/components/feedback/dialogs/use-state-dialog";
import { FormTextField } from "@/components/forms/form-text-field";
import { RowAction, RowActions } from "@/components/layout/actions/row-actions";
import { SettingsSection } from "@/components/layout/settings";
import { Timestamp } from "@/components/time/timestamp";
import { Item, ItemActions, ItemContent } from "@/components/ui/item";
import { Skeleton } from "@/components/ui/skeleton";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { memoryEditError, memoryInScope, memoryTextLimit } from "@/lib/agent-work/memory";
import { homedAgentsOptions } from "@/queries/agent-work/bridge/local";
import { memoryOptions, useMemoryActions } from "@/queries/agent-work/bridge/memory";
import { useDeviceTarget } from "@/queries/device/hooks";
import { Brain, Pencil, Trash2 } from "lucide-react";

const scopeMeta: Record<MemoryEntry["scope"]["kind"], { title: string }> = {
  profile: { title: "Profile" },
  notes: { title: "Notes" },
  subscription: { title: "Memory" },
  routine: { title: "Memory" },
};

type MemoryDialog = { kind: "edit" | "delete"; entry: MemoryEntry };

function MemoryEditor(props: {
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
    defaultValues: { text: props.entry.text },
    validationLogic: revalidateLogic({ mode: "submit", modeAfterSubmission: "change" }),
    validators: {
      onDynamic: ({ value }) => {
        const message = memoryEditError(props.entry, value.text, props.entries);
        return message ? { fields: { text: { message } } } : undefined;
      },
    },
    onSubmit: ({ value }) => props.onSave(value.text.trim()),
  });
  return (
    <FormDialog
      title="Edit memory"
      description="This changes what the agent remembers. Its scope and expiry stay the same."
      saveLabel="Save"
      pending={props.pending}
      error={props.error}
      errorDescription="We couldn't save this memory. Try again."
      onClose={props.onClose}
      onRestoreFocus={props.onRestoreFocus}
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
            maxLength={memoryTextLimit(props.entry.scope)}
          />
        )}
      </form.Field>
    </FormDialog>
  );
}

type AgentMemoryProps = {
  agentId: string;
  homeDevice: { name: string; current: boolean } | null;
  scope: MemoryScope;
};

export function AgentMemory(props: AgentMemoryProps) {
  const { userId, organizationId } = useWorkspaceScope();
  const target = useDeviceTarget(organizationId, undefined, props.agentId);
  const deviceId = target.kind === "device" ? target.device.deviceId : undefined;
  return (
    <DeviceMemory
      key={`${userId}:${organizationId}:${props.agentId}:${deviceId}`}
      {...props}
      deviceId={deviceId}
    />
  );
}

function DeviceMemory(props: AgentMemoryProps & { deviceId: string | undefined }) {
  const { userId, organizationId } = useWorkspaceScope();
  const { deviceId } = props;
  const enabled = !!userId && !!organizationId && !!deviceId;
  const homed = useQuery({
    ...homedAgentsOptions(userId, organizationId, deviceId),
    enabled,
  });
  const available =
    enabled && !!homed.data?.some((agent) => agent.userAgentId === props.agentId);
  const memory = useQuery({
    ...memoryOptions(userId, organizationId, props.agentId, deviceId),
    enabled: available,
  });
  const actions = useMemoryActions(userId, organizationId, props.agentId, deviceId);
  const region = useRef<HTMLDivElement>(null);
  const dialog = useStateDialog<MemoryDialog>(region);
  const entries = available ? (memory.data ?? []) : [];
  const editing =
    dialog.value?.kind === "edit"
      ? entries.find((entry) => entry.id === dialog.value?.entry.id)
      : undefined;
  const deleting = dialog.value?.kind === "delete" ? dialog.value.entry : undefined;
  const device = props.homeDevice?.name;
  const loaded = available && !!memory.data;
  const error = enabled ? (homed.error ?? (available ? memory.error : null)) : null;
  const scoped = memoryInScope(entries, props.scope);
  const checking = enabled && homed.isPending;
  const loading = (checking || (available && memory.isPending)) && !loaded;
  const meta = scopeMeta[props.scope.kind];

  return (
    <div ref={region} tabIndex={-1} className="outline-none">
      <SettingsSection title={meta.title}>
        <DesktopResourceBoundary
          available={available || checking || !!error}
          unavailableTitle={
            device ? `Memory is stored on ${device}` : "Memory is stored on its home desktop"
          }
          unavailableDescription={
            device
              ? `Open Substrate on ${device} to see and edit its memory.`
              : "Open the desktop app that runs this agent to see and edit its memory."
          }
          loading={loading}
          loadingView={
            <div role="status" aria-label="Loading memory" className="grid gap-4">
              {[0, 1].map((key) => (
                <div key={key} className="h-20 w-full">
                  <Skeleton />
                </div>
              ))}
            </div>
          }
          error={!!error && !loaded}
          errorTitle="Couldn't load memory"
          onRetry={() => {
            void homed.refetch();
            if (available) void memory.refetch();
          }}
        >
          {scoped.length === 0 ? (
            <ContentNotice
              variant="compact"
              icon={Brain}
              title={props.scope.kind === "notes" ? "No notes yet" : "No memory yet"}
            />
          ) : (
            <ul aria-label={meta.title} className="min-w-0 divide-y">
              {scoped.map((entry) => (
                <Item key={entry.id} asChild alignment="start">
                  <li className="group/row">
                    <ItemContent>
                      <p className="text-sm/relaxed wrap-anywhere whitespace-pre-wrap">
                        {entry.text}
                      </p>
                      {entry.expiresAt && (
                        <p className="mt-1 text-xs text-muted-foreground">
                          Expires <Timestamp value={entry.expiresAt} format="datetime" />
                        </p>
                      )}
                    </ItemContent>
                    <ItemActions>
                      <RowActions label="Memory actions">
                        <RowAction
                          label="Edit memory"
                          onClick={() => dialog.open({ kind: "edit", entry })}
                        >
                          <Pencil />
                        </RowAction>
                        <RowAction
                          label="Delete memory"
                          destructive
                          onClick={() => dialog.open({ kind: "delete", entry })}
                        >
                          <Trash2 />
                        </RowAction>
                      </RowActions>
                    </ItemActions>
                  </li>
                </Item>
              ))}
            </ul>
          )}
        </DesktopResourceBoundary>
      </SettingsSection>
      {available && editing && (
        <MemoryEditor
          key={editing.id}
          entry={editing}
          entries={entries}
          pending={actions.update.isPending}
          error={actions.update.error}
          onRestoreFocus={dialog.restoreFocus}
          onClose={() => {
            dialog.close();
            actions.update.reset();
          }}
          onSave={(text) =>
            actions.update.mutate({ id: editing.id, text }, { onSuccess: dialog.close })
          }
        />
      )}
      {available && deleting && (
        <ConfirmDialog
          title="Delete memory?"
          description="The agent will no longer remember this entry. You can't undo this."
          confirmLabel="Delete memory"
          destructive
          pending={actions.remove.isPending}
          error={actions.remove.error}
          errorDescription="We couldn't delete this memory. Try again."
          onRestoreFocus={dialog.restoreFocus}
          onConfirm={() => actions.remove.mutate(deleting.id, { onSuccess: dialog.close })}
          onClose={() => {
            dialog.close();
            actions.remove.reset();
          }}
        />
      )}
    </div>
  );
}
