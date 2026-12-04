import { assignableActors } from "@substrate/contracts/tasks/project-access";

import type { ReactNode } from "react";

import { taskPriorityOptions, taskStatusOptions } from "../task-cues/task-options";
import type { ProjectDetail, Task, TaskDraft } from "../types";
import { Property, PropertyList } from "@/components/layout/record-section";
import { ActorProperty } from "@/components/records/properties/actor-property";
import { DateProperty } from "@/components/records/properties/date-property";
import { SelectProperty } from "@/components/records/properties/select-property";

export function TaskProperties({
  detail,
  task,
  onChange,
  assignToMeAction,
  canEdit,
}: {
  detail: ProjectDetail;
  task: Task;
  onChange: (patch: Partial<TaskDraft>) => void;
  assignToMeAction?: ReactNode;
  canEdit: boolean;
}) {
  return (
    <PropertyList>
      <Property label="Status">
        <SelectProperty
          label="Status"
          value={task.status}
          options={taskStatusOptions}
          onChange={canEdit ? (status) => onChange({ status }) : undefined}
        />
      </Property>
      <Property label="Priority">
        <SelectProperty
          label="Priority"
          value={task.priority}
          options={taskPriorityOptions}
          onChange={canEdit ? (priority) => onChange({ priority }) : undefined}
        />
      </Property>
      <ActorProperty
        kind="task"
        value={task.assigneeActorEntityId}
        actors={canEdit ? assignableActors(detail, task.assigneeActorEntityId) : detail.actors}
        onChange={
          canEdit ? (assigneeActorEntityId) => onChange({ assigneeActorEntityId }) : undefined
        }
        action={assignToMeAction}
      />
      <Property label="Due date">
        <DateProperty
          label="Due date"
          value={task.dueDate}
          highlightOverdue
          onChange={canEdit ? (dueDate) => onChange({ dueDate }) : undefined}
        />
      </Property>
    </PropertyList>
  );
}
