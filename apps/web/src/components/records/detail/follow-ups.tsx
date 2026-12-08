import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";

import { useState } from "react";

import { CrmResourceBoundary } from "../record-resource-state";
import { FollowUpEditor } from "./follow-up-editor";
import { useFollowUpsEnabled } from "./use-follow-ups";
import { ContentNotice } from "@/components/feedback/content-notice";
import { LoadingState } from "@/components/feedback/states/loading-state";
import { RecordSectionAction, recordRows } from "@/components/layout/record-section";
import { PanelAddAction, PanelSection } from "@/components/records/panel/panel-section";
import { TaskStatusIcon } from "@/components/tasks/task-cues/task-status-icon";
import { DueDate } from "@/components/time/due-date";
import { Item, ItemActions, ItemContent, ItemMedia } from "@/components/ui/item";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { workLink } from "@/lib/navigation/record-links";
import { resourceState } from "@/lib/resource-state";
import { followUpsOptions } from "@/queries/crm/options";
import { ListTodo, Plus } from "lucide-react";

export function FollowUps({ entityId, canCreate }: { entityId: string; canCreate: boolean }) {
  if (!useFollowUpsEnabled()) return null;
  return <EnabledFollowUps entityId={entityId} canCreate={canCreate} />;
}

function EnabledFollowUps({ entityId, canCreate }: { entityId: string; canCreate: boolean }) {
  const { organizationId } = useWorkspaceScope();
  const query = useQuery(followUpsOptions(organizationId, entityId));
  const [creating, setCreating] = useState(false);
  const state = resourceState(query);
  const tasks = state.data?.tasks;
  return (
    <PanelSection
      id="followUps"
      empty={tasks?.length === 0}
      add={
        canCreate && (
          <PanelAddAction
            label="New follow-up"
            icon={<ListTodo aria-hidden="true" />}
            onClick={() => setCreating(true)}
          />
        )
      }
      overlay={
        creating && <FollowUpEditor entityId={entityId} onClose={() => setCreating(false)} />
      }
      aria-label="Follow-ups"
      title="Follow-ups"
      count={tasks?.length || undefined}
      description={!!tasks?.length && !state.data?.nextAction && "None of these has a due date."}
      actions={
        canCreate && (
          <RecordSectionAction label="New follow-up" onClick={() => setCreating(true)}>
            <Plus aria-hidden="true" />
          </RecordSectionAction>
        )
      }
    >
      <CrmResourceBoundary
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
                      <Link {...workLink(organizationId, task.projectEntityId, task.entityId)}>
                        <ItemMedia>
                          <TaskStatusIcon status={task.status} />
                        </ItemMedia>
                        <ItemContent className="min-w-0">
                          <span className="truncate">{task.title}</span>
                        </ItemContent>
                        <ItemActions>
                          {task.dueDate ? (
                            <DueDate value={task.dueDate} />
                          ) : (
                            <span className="text-xs text-muted-foreground">Unscheduled</span>
                          )}
                        </ItemActions>
                      </Link>
                    </Item>
                  </li>
                ))}
              </ul>
            )}
          </>
        )}
      </CrmResourceBoundary>
    </PanelSection>
  );
}
