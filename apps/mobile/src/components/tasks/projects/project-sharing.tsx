import { projectCapabilities } from "@substrate/contracts/access/capabilities";
import {
  atLeast,
  permissionLabels,
  permissionVerbs,
  type PermissionLevel,
} from "@substrate/contracts/access/levels";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { useState } from "react";
import { View } from "react-native";

import { TaskAssigneeAvatar } from "../cues/task-cues";
import { ShareAccessSheet, type SharePerson } from "@/components/crm/records/share-access-sheet";
import { AgentFace } from "@/components/messaging/shared/agent-face";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { Text } from "@/components/ui/text";
import { useAgentCatalog } from "@/features/agents/queries";
import { messagingKeys } from "@/features/messaging/keys";
import { errorText } from "@/features/records/format";
import { refreshRecordWrite } from "@/features/records/invalidation";
import { recordRequests, type ProjectDetail } from "@/features/records/requests";
import { PickerSheet } from "@/features/records/ui/sheet";
import { ErrorState } from "@/features/records/ui/states";
import { captureToast } from "@/lib/toast";
import type { QueryScope } from "@/queries/keys";
import { Bot, X } from "lucide-react-native";

const outcomes: Record<PermissionLevel, string> = {
  view: "can now view this project",
  comment: "can now comment on this project",
  edit: "can now edit this project",
  owner: "is now an owner",
};

/**
 * Who can open a project and which agents join its tasks, as the web "Share" / "View access" sheet:
 * add several people at once, change or remove one, and an Agents tab.
 */
export function ProjectSharing({
  scope,
  detail,
  onClose,
}: {
  scope: QueryScope;
  detail: ProjectDetail;
  onClose: () => void;
}) {
  const client = useQueryClient();
  const agents = useDiscussionAgents(scope, detail.project.entityId);
  const projectEntityId = detail.project.entityId;
  const project = detail.project.name;
  const canManage = projectCapabilities({
    level: detail.level,
    archived: !!detail.project.archivedAt,
  }).canManageAccess;
  const people: SharePerson[] = detail.actors.flatMap((actor) =>
    actor.type === "human" && actor.email
      ? [{ entityId: actor.entityId, name: actor.name, email: actor.email }]
      : [],
  );
  for (const member of detail.members)
    if (!people.some((person) => person.entityId === member.actorEntityId))
      people.push({ entityId: member.actorEntityId, name: member.name, email: "" });
  return (
    <ShareAccessSheet
      name={project}
      canManage={canManage}
      description="Share every task, subtask, and comment in this project. Linked messages keep their own access."
      accessNote="Direct access · These people's agents use the same access. Organization roles do not grant access to this project."
      people={people}
      members={detail.members}
      labels={permissionLabels}
      effect={(person, level) =>
        level
          ? `${person} will be able to ${permissionVerbs[level]} ${project} and all its tasks, subtasks, and comments. Their agents get the same access.`
          : `${person} will lose direct access to ${project} and all its tasks, subtasks, and comments. Their agents also lose access. Linked messages keep their own access.`
      }
      outcome={(level) => outcomes[level]}
      renderAvatar={(member) => (
        <TaskAssigneeAvatar
          assignee={detail.actors.find((actor) => actor.entityId === member.actorEntityId)}
          assigned
        />
      )}
      onSave={async (actorEntityId, level) => {
        await recordRequests.mutateTasks(
          level === null
            ? {
                action: "revoke",
                organizationId: scope.organizationId,
                projectEntityId,
                actorEntityId,
              }
            : {
                action: "share",
                organizationId: scope.organizationId,
                projectEntityId,
                actorEntityId,
                level,
              },
        );
      }}
      onSettled={() => void refreshRecordWrite(client, scope, { family: "tasks", action: "share" })}
      onClose={onClose}
      tabs={[
        {
          value: "agents",
          label: "Agents",
          count: agents.data?.length,
          content: <ProjectAgents scope={scope} detail={detail} agents={agents} />,
        },
      ]}
    />
  );
}

function useDiscussionAgents(scope: QueryScope, containerEntityId: string) {
  return useQuery({
    queryKey: messagingKeys.discussionAgents(scope, containerEntityId),
    queryFn: ({ signal }) =>
      recordRequests.discussionAgents(
        { organizationId: scope.organizationId, containerEntityId },
        { signal },
      ),
    retry: false,
  });
}

/** The agents that join every task discussion in a project. Commenters add their own agents. */
function ProjectAgents({
  scope,
  detail,
  agents,
}: {
  scope: QueryScope;
  detail: ProjectDetail;
  agents: ReturnType<typeof useDiscussionAgents>;
}) {
  const client = useQueryClient();
  const containerEntityId = detail.project.entityId;
  const canAdd = !detail.project.archivedAt && atLeast(detail.level, "comment");
  const catalog = useAgentCatalog(scope);
  const [adding, setAdding] = useState(false);
  const target = { organizationId: scope.organizationId, containerEntityId };
  const onSettled = () =>
    client.invalidateQueries({
      queryKey: messagingKeys.discussionAgents(scope, containerEntityId),
    });
  const add = useMutation({
    mutationFn: (agentId: string) => recordRequests.addDiscussionAgent({ ...target, agentId }),
    onSettled,
  });
  const remove = useMutation({
    mutationFn: (actorId: string) => recordRequests.removeDiscussionAgent({ ...target, actorId }),
    onSettled,
  });
  if (agents.isError)
    return (
      <ErrorState
        compact
        error={agents.error}
        noun="agents"
        onRetry={() => void agents.refetch()}
      />
    );
  if (!agents.data) return null;
  const added = new Set(agents.data.flatMap((agent) => (agent.agentId ? [agent.agentId] : [])));
  const available = (catalog.data?.agents ?? []).filter(
    (agent) =>
      agent.enabled && agent.organizationId === scope.organizationId && !added.has(agent.id),
  );
  const pending = add.isPending || remove.isPending;
  return (
    <>
      <View className="gap-1">
        <Text className="text-xs font-medium text-muted-foreground">
          Agents in task discussions
        </Text>
        <Text className="text-xs text-muted-foreground">
          These agents join every task discussion in this project, including new ones. They read
          with their owner&apos;s access and act only when their owner asks.
        </Text>
      </View>
      {canAdd && available.length ? (
        <Button
          variant="outline"
          size="sm"
          className="self-start"
          disabled={pending}
          onPress={() => setAdding(true)}
        >
          <Icon as={Bot} className="size-4 text-foreground" />
          <Text>Add agent</Text>
        </Button>
      ) : null}
      {agents.data.length ? (
        agents.data
          .toSorted((a, b) => a.name.localeCompare(b.name))
          .map((agent) => (
            <View key={agent.actorId} className="min-h-12 flex-row items-center gap-3">
              <AgentFace name={agent.name} code={agent.avatar} size="sm" ambient="off" />
              <View className="min-w-0 flex-1">
                <Text numberOfLines={1} className="text-sm font-medium">
                  {agent.name}
                </Text>
                <Text className="text-xs text-muted-foreground">
                  {agent.agentId ? "Your agent" : "Another member's agent"}
                </Text>
              </View>
              {agent.agentId ? (
                <Button
                  variant="ghost"
                  size="icon"
                  disabled={pending}
                  accessibilityLabel={`Stop adding ${agent.name} to new tasks`}
                  onPress={() => {
                    const feedback = captureToast();
                    remove.mutate(agent.actorId, {
                      onSuccess: () =>
                        feedback.success(
                          `${agent.name} no longer joins new tasks. It stays in discussions it joined.`,
                        ),
                      onError: (error) =>
                        feedback.error(errorText(error, "Couldn't remove the agent. Try again.")),
                    });
                  }}
                >
                  <Icon as={X} className="size-4 text-muted-foreground" />
                </Button>
              ) : null}
            </View>
          ))
      ) : (
        <Text className="text-sm text-muted-foreground">
          No agents join this project&apos;s tasks yet.
        </Text>
      )}
      {adding ? (
        <PickerSheet
          title="Search your agents"
          searchable
          value={null}
          choices={available.map((agent) => ({ value: agent.id, label: agent.name }))}
          onSelect={(agentId) => {
            const agent = available.find((candidate) => candidate.id === agentId);
            if (!agent) return;
            const feedback = captureToast();
            add.mutate(agent.id, {
              onSuccess: () => feedback.success(`${agent.name} joins this project's tasks.`),
              onError: (error) =>
                feedback.error(errorText(error, "Couldn't add the agent. Try again.")),
            });
          }}
          onClose={() => setAdding(false)}
        />
      ) : null}
    </>
  );
}
