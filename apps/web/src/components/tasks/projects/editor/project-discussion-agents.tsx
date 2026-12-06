import { atLeast } from "@substrate/contracts/access/levels";

import { useQuery } from "@tanstack/react-query";

import type { DiscussionAgent } from "@/api/messaging/requests";
import { actionErrorMessage } from "@/components/feedback/action-error-message";
import { ErrorState } from "@/components/feedback/states/error-state";
import { RowAction, RowActions } from "@/components/layout/actions/row-actions";
import { ActorAvatar } from "@/components/people/actor-avatar";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { FieldDescription } from "@/components/ui/field";
import { Heading } from "@/components/ui/heading";
import {
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemMedia,
  ItemTitle,
} from "@/components/ui/item";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { actorIdentity } from "@/lib/actors/identity";
import { agentCatalogQueryOptions } from "@/queries/agents/catalog";
import {
  discussionAgentsQueryOptions,
  useDiscussionAgentMutations,
} from "@/queries/messaging/discussion-agents";
import { useLoadedProject } from "@/queries/tasks/use-project";
import { Bot, ChevronDown, X } from "lucide-react";
import { toast } from "sonner";

/** The agents that join every task discussion in a project. Commenters add their own agents. */
export function ProjectDiscussionAgents({ projectEntityId }: { projectEntityId: string }) {
  const { organizationId, userId } = useWorkspaceScope();
  const { resource } = useLoadedProject(organizationId, projectEntityId);
  const detail = resource.data;
  const canAdd = !!detail && !detail.project.archivedAt && atLeast(detail.level, "comment");
  const defaults = useQuery(discussionAgentsQueryOptions(organizationId, projectEntityId));
  const catalog = useQuery({ ...agentCatalogQueryOptions(userId), enabled: canAdd });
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
  const available = (catalog.data?.agents ?? []).filter(
    (agent) => agent.enabled && agent.organizationId === organizationId && !added.has(agent.id),
  );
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
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="outline" size="sm" disabled={pending}>
                <Bot aria-hidden="true" />
                Add agent <ChevronDown aria-hidden="true" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              {available.map((agent) => (
                <DropdownMenuItem
                  key={agent.id}
                  onSelect={() =>
                    add.mutate(agent.id, {
                      onSuccess: () => toast.success(`${agent.name} joins this project’s tasks.`),
                      onError: onError("Couldn’t add the agent. Try again."),
                    })
                  }
                >
                  <ActorAvatar
                    actor={actorIdentity({
                      type: "agent",
                      name: agent.name,
                      avatar: agent.avatar,
                    })}
                    size="xs"
                  />
                  {agent.name}
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </div>
      {defaults.data.length ? (
        <ul aria-label="Agents in task discussions" className="grid min-w-0 gap-1">
          {defaults.data.map((agent) => (
            <DiscussionAgentRow
              key={agent.actorId}
              agent={agent}
              disabled={pending}
              onRemove={
                agent.agentId
                  ? () =>
                      remove.mutate(agent.actorId, {
                        onSuccess: () =>
                          toast.success(
                            `${agent.name} no longer joins new tasks. It stays in discussions it joined.`,
                          ),
                        onError: onError("Couldn’t remove the agent. Try again."),
                      })
                  : undefined
              }
            />
          ))}
        </ul>
      ) : (
        <FieldDescription>No agents join this project’s tasks yet.</FieldDescription>
      )}
    </section>
  );
}

function DiscussionAgentRow({
  agent,
  disabled,
  onRemove,
}: {
  agent: DiscussionAgent;
  disabled: boolean;
  onRemove?: () => void;
}) {
  const actor = actorIdentity({ type: "agent", name: agent.name, avatar: agent.avatar });
  return (
    <Item asChild size="xs" className="group/row min-w-0 flex-nowrap">
      <li>
        <ItemMedia>
          <ActorAvatar actor={actor} />
        </ItemMedia>
        <ItemContent className="min-w-0">
          <ItemTitle className="max-w-full">
            <span className="truncate">{agent.name}</span>
          </ItemTitle>
          <ItemDescription>
            {agent.agentId ? "Your agent" : "Another member’s agent"}
          </ItemDescription>
        </ItemContent>
        {onRemove && (
          <ItemActions>
            <RowActions label={`Actions for ${agent.name}`}>
              <RowAction
                label={`Stop adding ${agent.name} to new tasks`}
                destructive
                disabled={disabled}
                onClick={onRemove}
              >
                <X aria-hidden="true" />
              </RowAction>
            </RowActions>
          </ItemActions>
        )}
      </li>
    </Item>
  );
}
