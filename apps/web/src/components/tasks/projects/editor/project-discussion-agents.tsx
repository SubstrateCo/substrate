import { atLeast } from "@substrate/contracts/access/levels";
import type { ExternalProvider } from "@substrate/contracts/external-assistants";

import { useQuery } from "@tanstack/react-query";

import { actionErrorMessage } from "@/components/feedback/action-error-message";
import { ErrorState } from "@/components/feedback/states/error-state";
import { ActorSelect } from "@/components/people/actor-select";
import { PeopleList } from "@/components/people/people-list";
import { PersonRow } from "@/components/people/person-row";
import { Button } from "@/components/ui/button";
import { FieldDescription } from "@/components/ui/field";
import { Heading } from "@/components/ui/heading";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { actorIdentity } from "@/lib/actors/identity";
import { useOwnAgentTargets } from "@/queries/agents/own-agent-targets";
import {
  discussionAgentsQueryOptions,
  useDiscussionAgentMutations,
} from "@/queries/messaging/discussion-agents";
import { useLoadedProject } from "@/queries/tasks/use-project";
import { Bot, X } from "lucide-react";
import { toast } from "sonner";

/** Whose agent or external assistant it is, on its row. */
function discussionAgentMeta(agent: { agentId: string | null; provider: ExternalProvider | null }) {
  const kind = agent.provider ? "assistant" : "agent";
  return agent.agentId ? `Your ${kind}` : `Another member’s ${kind}`;
}

/** The agents that join every task discussion in a project. Commenters add their own agents. */
export function ProjectDiscussionAgents({ projectEntityId }: { projectEntityId: string }) {
  const { organizationId, userId } = useWorkspaceScope();
  const { resource } = useLoadedProject(organizationId, projectEntityId);
  const detail = resource.data;
  const canAdd = !!detail && !detail.project.archivedAt && atLeast(detail.level, "comment");
  const defaults = useQuery(discussionAgentsQueryOptions(organizationId, projectEntityId));
  const own = useOwnAgentTargets(userId, organizationId, canAdd);
  const { add, remove } = useDiscussionAgentMutations(organizationId, projectEntityId);
  if (defaults.isError)
    return (
      <ErrorState
        title="Couldn’t load agents"
        variant="compact"
        onRetry={() => void defaults.refetch()}
      />
    );
  if (!detail || !defaults.data) return null;
  const added = new Set(defaults.data.flatMap((agent) => (agent.agentId ? [agent.agentId] : [])));
  const available = own.targets.filter((agent) => !added.has(agent.id));
  const pending = add.isPending || remove.isPending;
  const onError = (fallback: string) => (error: Error) =>
    toast.error(actionErrorMessage(error, fallback));
  return (
    <section className="grid min-w-0 gap-2" aria-label="Agents">
      <div className="flex items-start justify-between gap-4">
        <div className="grid gap-1">
          <Heading level={3} variant="label">
            Agents in task discussions
          </Heading>
          <FieldDescription>
            These agents join every task discussion in this project, including new ones. They read
            with their owner’s access and act only when their owner asks.
          </FieldDescription>
        </div>
        {canAdd && available.length > 0 && (
          <ActorSelect
            value={null}
            unassigned={false}
            searchLabel="Search your agents and assistants"
            actors={available.map((agent) => ({
              entityId: agent.id,
              type: "agent",
              name: agent.name,
              avatar: agent.avatar,
              provider: agent.provider,
            }))}
            disabled={pending}
            onChange={(agentId) => {
              const agent = available.find((candidate) => candidate.id === agentId);
              if (!agent) return;
              add.mutate(agent.id, {
                onSuccess: () => toast.success(`${agent.name} joins this project’s tasks.`),
                onError: onError("Couldn’t add the agent. Try again."),
              });
            }}
            trigger={<Button type="button" variant="outline" size="sm" />}
          >
            <Bot aria-hidden="true" />
            Add agent
          </ActorSelect>
        )}
      </div>
      {defaults.data.length ? (
        <PeopleList
          label="Agents in task discussions"
          items={defaults.data.toSorted((a, b) => a.name.localeCompare(b.name))}
          itemKey={(agent) => agent.actorId}
          searchable={(agent) => agent}
          renderItem={(agent) => (
            <PersonRow
              actor={actorIdentity({
                type: "agent",
                name: agent.name,
                avatar: agent.avatar,
                provider: agent.provider,
              })}
              meta={discussionAgentMeta(agent)}
              disabled={pending}
              remove={
                agent.agentId
                  ? {
                      label: `Stop adding ${agent.name} to new tasks`,
                      icon: <X aria-hidden="true" />,
                      onRemove: () =>
                        remove.mutate(agent.actorId, {
                          onSuccess: () =>
                            toast.success(
                              `${agent.name} no longer joins new tasks. It stays in discussions it joined.`,
                            ),
                          onError: onError("Couldn’t remove the agent. Try again."),
                        }),
                    }
                  : undefined
              }
            />
          )}
        />
      ) : (
        <FieldDescription>No agents join this project’s tasks yet.</FieldDescription>
      )}
    </section>
  );
}
