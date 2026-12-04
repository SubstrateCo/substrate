import type { MemoryEntry } from "@substrate/contracts/agent-work";

import { useQuery } from "@tanstack/react-query";

import { useRef } from "react";

import { AgentMemoryView } from "./agent-memory-view";
import { MemoryEditor } from "./memory-editor";
import { ConfirmDialog } from "@/components/feedback/dialogs/confirm-dialog";
import { useStateDialog } from "@/components/feedback/dialogs/use-state-dialog";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { groupMemories } from "@/lib/agent-work/memory";
import { homedAgentsOptions, localWorkEnabled } from "@/queries/agent-work/bridge/local";
import { memoryOptions, useMemoryActions } from "@/queries/agent-work/bridge/memory";
import { routinesOptions, subscriptionsOptions } from "@/queries/agent-work/server";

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
  return (
    <div ref={region} tabIndex={-1} className="outline-none">
      <AgentMemoryView
        available={available}
        device={homeDevice?.name}
        loading={(localWorkEnabled(userId) && homed.isPending) || (available && memory.isPending)}
        loaded={available && !!memory.data}
        error={homed.error ?? (available ? memory.error : null)}
        groups={groupMemories(entries, subscriptions.data ?? [], routines.data ?? [])}
        onRetry={() => {
          void homed.refetch();
          if (available) void memory.refetch();
        }}
        onEdit={(entry) => editor.open(entry)}
        onDelete={(entry) => deletion.open(entry)}
      />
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
