import { useQuery } from "@tanstack/react-query";

import { useState } from "react";

import { FollowUpEditor } from "./follow-up-editor";
import { useAgentAction } from "@/components/agents/prompts/use-agent-action";
import { ContentNotice } from "@/components/feedback/content-notice";
import { LoadingState } from "@/components/feedback/states/loading-state";
import { IntentLink } from "@/components/layout/navigation/intent-link";
import { recordRows } from "@/components/layout/record-section";
import type { WorkspaceReference } from "@/components/messaging/references/entity-reference";
import { PanelSection } from "@/components/records/panel/panel-section";
import { RecordResourceBoundary } from "@/components/records/record-resource-state";
import { TaskStatusIcon } from "@/components/tasks/task-cues/task-status-icon";
import { DueDate } from "@/components/time/due-date";
import { Item, ItemActions, ItemContent, ItemMedia } from "@/components/ui/item";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { recordPrompt } from "@/lib/agents/action-prompt";
import { workLink } from "@/lib/navigation/record-links";
import { resourceState } from "@/lib/resource-state";
import { followUpsOptions } from "@/queries/crm/options";
import { ListTodo } from "lucide-react";

export function FollowUps({
  entityId,
  name,
  kind,
  canCreate,
}: {
  entityId: string;
  name: string;
  kind: WorkspaceReference["kind"];
  canCreate: boolean;
}) {
  const { organizationId } = useWorkspaceScope();
  const query = useQuery(followUpsOptions(organizationId, entityId));
  const [creating, setCreating] = useState(false);
  const askAgent = useAgentAction();
  const state = resourceState(query);
  const tasks = state.data?.tasks;
  return (
    <PanelSection
      id="followUps"
      empty={tasks?.length === 0}
      create={
        canCreate && {
          label: "New follow-up",
          icon: ListTodo,
          onClick: () =>
            askAgent(
              recordPrompt(
                kind,
                entityId,
                name,
                (token) =>
                  `Create a follow-up task for ${token}, preserving it as the source record. Task, project, assignee and due date: `,
                "tasks",
              ),
              () => setCreating(true),
            ),
        }
      }
      overlay={
        creating && <FollowUpEditor entityId={entityId} onClose={() => setCreating(false)} />
      }
      aria-label="Follow-ups"
      title="Follow-ups"
      count={tasks?.length || undefined}
      description={!!tasks?.length && !state.data?.nextAction && "None of these has a due date."}
    >
      <RecordResourceBoundary
        compact
        noun="follow-ups"
        state={state}
        onRetry={() => void query.refetch()}
        loading={<LoadingState label="Loading follow-ups" variant="inline" />}
      >
        {(data) => (
          <>
            {!data.tasks.length && (
              <ContentNotice variant="inline" title="No open follow-ups you can read" />
            )}
            {data.tasks.length > 0 && (
              <ul className={recordRows}>
                {data.tasks.map((task) => (
                  <li key={task.entityId}>
                    <Item asChild size="xs">
                      <IntentLink
                        {...workLink(organizationId, task.projectEntityId, task.entityId)}
                        intent={{ organizationId, kind: "task", id: task.entityId }}
                      >
                        <ItemMedia>
                          <TaskStatusIcon status={task.status} />
                        </ItemMedia>
                        <ItemContent>
                          <span className="truncate">{task.title}</span>
                        </ItemContent>
                        <ItemActions>
                          {task.dueDate ? (
                            <DueDate value={task.dueDate} />
                          ) : (
                            <span className="text-xs text-muted-foreground">Unscheduled</span>
                          )}
                        </ItemActions>
                      </IntentLink>
                    </Item>
                  </li>
                ))}
              </ul>
            )}
          </>
        )}
      </RecordResourceBoundary>
    </PanelSection>
  );
}
