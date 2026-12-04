import type { AgentConfiguration } from "@substrate/contracts/agents";

import { AgentForm } from "@/components/agents/editors/agent-form";
import { useAgentFieldRenderers } from "@/components/agents/editors/use-agent-field-renderers";
import { DangerZoneCard } from "@/components/feedback/dialogs/danger-zone-card";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { useAgentMutations } from "@/queries/agents/mutations";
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
  const pending = save.isPending || remove.isPending;
  return (
    <div className="grid min-w-0 gap-6">
      <AgentForm
        key={agent.id}
        {...renderers}
        agent={agent}
        pending={pending}
        error={save.variables?.id === agent.id ? save.error : null}
        onResetError={() => save.reset()}
        onSave={(input, options) => save.mutate(input, { onSuccess: options.onSuccess })}
      />
      <DangerZoneCard
        title="Delete agent"
        actionLabel={`Delete ${agent.name}`}
        description="Its direct conversations are deleted. Messages in shared conversations stay. You can’t undo this."
        confirmTitle={`Delete ${agent.name}?`}
        confirmDescription="This deletes its direct conversations and all their messages in every workspace. Messages in shared conversations stay. This can’t be undone."
        pending={pending}
        error={remove.error}
        errorDescription="We couldn’t delete this agent. Try again."
        onReset={() => remove.reset()}
        onConfirm={(onDone) =>
          remove.mutate(agent.id, {
            onSuccess: () => {
              toast.success("Agent deleted.");
              onDone();
              onDeleted();
            },
          })
        }
      />
    </div>
  );
}
