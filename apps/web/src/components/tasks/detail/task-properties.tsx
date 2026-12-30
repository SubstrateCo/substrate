import { assignableActors } from "@substrate/contracts/tasks/project-access";

import { useState, type ReactNode } from "react";

import { taskPriorityOptions, taskStatusOptions } from "../task-cues/task-options";
import type { ProjectDetail, Task, TaskDraft } from "../types";
import { OptionSelect, type SelectOption } from "@/components/forms/option-select";
import { LabelPicker } from "@/components/labels/label-picker";
import { NotSet, Property, PropertyList } from "@/components/layout/record-section";
import { ActorProperty } from "@/components/records/properties/actor-property";
import { DateProperty } from "@/components/records/properties/date-property";
import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { ChevronDown } from "lucide-react";

export function TaskProperties({
  editable,
  task,
  detail,
  canEdit,
  pending,
  onChange,
  items,
  status,
}: {
  editable: (id: string) => boolean;
  task: Task;
  detail: Pick<ProjectDetail, "actors"> & { currentActorEntityId: string };
  canEdit: boolean;
  pending: boolean;
  onChange: (patch: Partial<TaskDraft>) => void;
  items: readonly string[];
  status?: ReactNode;
}) {
  const { organizationId } = useWorkspaceScope();
  const [labelsOpen, setLabelsOpen] = useState(false);
  const currentActor =
    items.includes("assignee") && canEdit && !task.assigneeActorEntityId
      ? detail.actors.find((actor) => actor.entityId === detail.currentActorEntityId)
      : undefined;
  const change = <K extends keyof TaskDraft>(id: K) =>
    canEdit && editable(id) ? (value: TaskDraft[K]) => onChange({ [id]: value }) : undefined;
  return (
    <div className="grid min-w-0 gap-4">
      <PropertyList>
        {items.includes("status") &&
          (status ?? (
            <Property label="Status">
              <SelectProperty
                label="Status"
                value={task.status}
                options={taskStatusOptions}
                onChange={change("status")}
              />
            </Property>
          ))}
        {items.includes("assignee") && (
          <ActorProperty
            kind="task"
            value={task.assigneeActorEntityId}
            actors={canEdit ? assignableActors(detail, task.assigneeActorEntityId) : detail.actors}
            onChange={change("assigneeActorEntityId")}
            action={
              currentActor?.assignable ? (
                <Button
                  type="button"
                  variant="outline"
                  size="xs"
                  disabled={pending}
                  onClick={() => onChange({ assigneeActorEntityId: currentActor.entityId })}
                >
                  Assign to me
                </Button>
              ) : undefined
            }
          />
        )}
        {items.includes("dueDate") && (
          <Property label="Due date">
            <DateProperty
              label="Due date"
              value={task.dueDate}
              highlightOverdue
              onChange={change("dueDate")}
            />
          </Property>
        )}
        {items.includes("priority") && (
          <Property label="Priority">
            <SelectProperty
              label="Priority"
              value={task.priority}
              options={taskPriorityOptions}
              onChange={change("priority")}
            />
          </Property>
        )}
      </PropertyList>
      {items.includes("labels") && (
        <Collapsible open={labelsOpen} onOpenChange={setLabelsOpen} asChild>
          <div className="grid min-w-0 gap-2">
            <div className="-ml-2 grid w-fit justify-self-start">
              <CollapsibleTrigger asChild>
                <Button variant="disclosure" size="xs">
                  Labels{task.labelIds?.length ? ` · ${task.labelIds.length}` : ""}
                  <ChevronDown
                    aria-hidden="true"
                    className={labelsOpen ? "rotate-180" : undefined}
                  />
                </Button>
              </CollapsibleTrigger>
            </div>
            <CollapsibleContent>
              <LabelPicker
                organizationId={organizationId}
                value={task.labelIds ?? []}
                disabled={pending}
                onChange={canEdit ? (labelIds) => onChange({ labelIds }) : undefined}
              />
            </CollapsibleContent>
          </div>
        </Collapsible>
      )}
    </div>
  );
}

function SelectProperty<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: readonly SelectOption<T>[];
  onChange?: (value: T) => void;
}) {
  const selected = options.find((option) => option.value === value);
  const content = selected && (
    <span className="flex min-w-0 items-center gap-2">
      <span className="flex size-5 shrink-0 items-center justify-center">{selected.icon}</span>
      <span>{selected.label}</span>
    </span>
  );
  if (!onChange) return content ?? <NotSet />;
  return (
    <div className="-ml-2.5 grid w-fit max-w-full min-w-0">
      <OptionSelect
        value={value}
        options={options}
        onChange={(next) => {
          if (next !== value) onChange(next);
        }}
        trigger={{ variant: "ghost", size: "sm", "aria-label": label, children: content }}
        content={{ position: "popper", align: "start" }}
      />
    </div>
  );
}
