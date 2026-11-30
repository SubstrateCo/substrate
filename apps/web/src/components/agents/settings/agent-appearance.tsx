import { randomAvatarCode } from "@substrate/agent-avatars/config";
import type { AgentConfiguration } from "@substrate/contracts/agents";

import { AgentAppearanceView } from "./agent-appearance-view";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { useAgentAvatarMutation } from "@/queries/agents/mutations";

/** A random look that differs from the current one. */
function differentRandomAvatar(current: string) {
  let next = randomAvatarCode(crypto.randomUUID());
  while (next === current) next = randomAvatarCode(crypto.randomUUID());
  return next;
}

export function AgentAppearance({ agent }: { agent: AgentConfiguration }) {
  const { userId } = useWorkspaceScope();
  const save = useAgentAvatarMutation(userId);
  return (
    <AgentAppearanceView
      name={agent.name}
      avatar={agent.avatar}
      error={save.variables?.id === agent.id ? save.error : null}
      onChange={(avatar) => save.mutate({ id: agent.id, avatar })}
      onRandomize={() => save.mutate({ id: agent.id, avatar: differentRandomAvatar(agent.avatar) })}
    />
  );
}
