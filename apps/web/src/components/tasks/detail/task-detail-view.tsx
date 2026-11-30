import type { ProjectCapabilities } from "@substrate/contracts/access/capabilities";

import { useId, useState, type ReactNode } from "react";

import { ProjectIcon } from "../projects/project-icon";
import type { ProjectDetail, Task, TaskDraft } from "../types";
import { TaskProperties } from "./task-properties";
import { TaskSubtasks } from "./task-subtasks";
import { ActionTooltip } from "@/components/feedback/action-tooltip";
import { useFocusAfterRender } from "@/components/feedback/use-focus-after-render";
import { RecordDescription } from "@/components/records/record-description";
import { RecordDetailLayout, RecordTitle } from "@/components/records/record-detail-layout";
import { RelatedPanel } from "@/components/records/related-panel";
import { Button } from "@/components/ui/button";
import { Pressable } from "@/components/ui/pressable";
import { hiddenTask } from "@/lib/tasks/task-status";
import { ChevronRight, Pencil } from "lucide-react";

export function TaskDetail({
  detail,
  capabilities,
  task,
  onSelectTask,
  onSubtask,
  onUpdate,
  renderEditor,
  actions,
  assignToMeAction,
  links,
  children,
}: {
  detail: ProjectDetail;
  capabilities: ProjectCapabilities;
  task: Task;
  onSelectTask: (id: string) => void;
  onSubtask?: () => void;
  onUpdate: (patch: Partial<TaskDraft>) => void;
  renderEditor: (onDone: () => void) => ReactNode;
  actions?: ReactNode;
  assignToMeAction?: ReactNode;
  links?: ReactNode;
  children: ReactNode;
}) {
  const [editing, setEditing] = useState(false);
  const editButtonId = useId();
  const focusAfterRender = useFocusAfterRender();
  const stopEditing = () => {
    setEditing(false);
    focusAfterRender(() => document.getElementById(editButtonId));
  };
  const { canEdit } = capabilities;
  const startEditing = canEdit ? () => setEditing(true) : undefined;
  const parent = task.parentTaskEntityId
    ? detail.tasks.find((candidate) => candidate.entityId === task.parentTaskEntityId)
    : undefined;
  const subtasks = detail.tasks.filter(
    (candidate) => candidate.parentTaskEntityId === task.entityId,
  );
  return (
    <section aria-label="Task details" className="flex min-h-0 min-w-0 flex-1 flex-col">
      <RecordDetailLayout
        name={task.title}
        archived={false}
        headerTitle={
          <nav
            aria-label="Task location"
            className="flex min-w-0 flex-1 items-center gap-1 text-xs text-muted-foreground"
          >
            <ProjectIcon image={detail.project.image} className="size-3.5" />
            <span className="truncate" title={detail.project.name}>
              {detail.project.name}
            </span>
            {task.parentTaskEntityId && (
              <>
                <ChevronRight aria-hidden="true" className="size-3 shrink-0" />
                {parent ? (
                  <ActionTooltip label={parent.title}>
                    <Pressable
                      className="min-w-0 truncate hover:text-foreground"
                      onClick={() => onSelectTask(parent.entityId)}
                    >
                      {parent.title}
                    </Pressable>
                  </ActionTooltip>
                ) : (
                  <span className="truncate">{hiddenTask}</span>
                )}
              </>
            )}
          </nav>
        }
        tools={{
          menu: (
            <>
              {startEditing && !editing && (
                <ActionTooltip label="Edit title and description">
                  <Button
                    id={editButtonId}
                    variant="ghost"
                    size="icon-sm"
                    aria-label="Edit task"
                    onClick={startEditing}
                  >
                    <Pencil aria-hidden="true" />
                  </Button>
                </ActionTooltip>
              )}
              {actions}
            </>
          ),
        }}
        title={
          <TaskTitleBlock
            task={task}
            editor={editing && startEditing ? renderEditor(stopEditing) : undefined}
            onEdit={startEditing}
          />
        }
        properties={
          <TaskProperties
            detail={detail}
            task={task}
            canEdit={canEdit}
            onChange={onUpdate}
            assignToMeAction={assignToMeAction}
          />
        }
      >
        <TaskSubtasks
          subtasks={subtasks}
          onSelect={onSelectTask}
          onCreate={canEdit ? onSubtask : undefined}
        />
        {links}
        <RelatedPanel
          entityId={task.entityId}
          canEdit={canEdit}
          structure={false}
          excludeRelations={["blocks", "duplicates"]}
        />
        {children}
      </RecordDetailLayout>
    </section>
  );
}

function TaskTitleBlock({
  task,
  editor,
  onEdit,
}: {
  task: Task;
  editor?: ReactNode;
  onEdit?: () => void;
}) {
  if (editor) return editor;
  return (
    <RecordTitle name={task.title} archived={false}>
      <RecordDescription description={task.description} onAdd={onEdit} />
    </RecordTitle>
  );
}
