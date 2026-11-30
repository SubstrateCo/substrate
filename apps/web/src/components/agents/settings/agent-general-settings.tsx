import type { AgentConfiguration } from "@substrate/contracts/agents";

import { AgentForm } from "@/components/agents/editors/agent-form";
import { useAgentFieldRenderers } from "@/components/agents/editors/use-agent-field-renderers";
import { ConfirmDialog } from "@/components/feedback/confirm-dialog";
import { useStateDialog } from "@/components/feedback/use-state-dialog";
import { SettingsCard } from "@/components/layout/settings-section";
import { Button } from "@/components/ui/button";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { useAgentMutations } from "@/queries/agents/mutations";
import { Trash2 } from "lucide-react";
import { toast } from "sonner";

export function AgentGeneralSettings({
  agent,
  onDeleted,
}: {
  agent: AgentConfiguration;
  onDeleted: () => void;
}) {
  const { userId } = useWorkspaceScope();
  const { save, remove } = useAgentMutations(userId);
  const renderers = useAgentFieldRenderers(agent.id);
  const deletion = useStateDialog<true>();
  const pending = save.isPending || remove.isPending;
  return (
    <div className="grid min-w-0 gap-8">
      <AgentForm
        key={agent.id}
        {...renderers}
        agent={agent}
        pending={pending}
        error={save.variables?.id === agent.id ? save.error : null}
        onResetError={() => save.reset()}
        onSave={(input, options) => save.mutate(input, { onSuccess: options.onSuccess })}
      />
      <SettingsCard
        tone="destructive"
        title="Delete agent"
        description="Messages it posted stay. You can’t undo this."
      >
        <Button
          type="button"
          variant="destructive"
          size="sm"
          className="justify-self-start"
          aria-label={`Delete ${agent.name}`}
          disabled={pending}
          onClick={() => {
            remove.reset();
            deletion.open(true);
          }}
        >
          <Trash2 aria-hidden="true" />
          Delete agent
        </Button>
      </SettingsCard>
      {deletion.value && (
        <ConfirmDialog
          title={`Delete ${agent.name}?`}
          description="This can’t be undone. Messages it posted will stay."
          confirmLabel="Delete agent"
          destructive
          pending={pending}
          error={remove.error}
          errorDescription="We couldn’t delete this agent. Try again."
          onRestoreFocus={deletion.restoreFocus}
          onClose={() => {
            deletion.close();
            remove.reset();
          }}
          onConfirm={() =>
            remove.mutate(agent.id, {
              onSuccess: () => {
                toast.success("Agent deleted.");
                deletion.close();
                onDeleted();
              },
            })
          }
        />
      )}
    </div>
  );
}
