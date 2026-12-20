import type { ProjectTaskConfiguration } from "@substrate/contracts/tasks/configuration";

import { useState } from "react";

import { useWorkflowHistory } from "./workflows/use-workflow-history";
import { WorkflowEditor } from "./workflows/workflow-editor";
import { autoPositions, newWorkflow } from "./workflows/workflow-model";
import { ActionTooltip } from "@/components/feedback/actions/action-tooltip";
import { Button } from "@/components/ui/button";
import { Heading } from "@/components/ui/heading";
import { ArrowLeft, ArrowRight, GitBranch, Plus, Redo2, Undo2 } from "lucide-react";

export function TaskWorkflows({
  value,
  onChange,
}: {
  value: ProjectTaskConfiguration;
  onChange: (value: ProjectTaskConfiguration) => void;
}) {
  const [selectedId, setSelectedId] = useState<string>();
  const history = useWorkflowHistory(value, onChange);
  const workflow = value.catalog.lifecycles.find((item) => item.id === selectedId);
  const create = () => {
    const names = new Set(value.catalog.lifecycles.map((item) => item.name.toLocaleLowerCase()));
    let number = 1;
    while (names.has(`workflow ${number}`)) number++;
    const next = newWorkflow(`Workflow ${number}`);
    history.commit({
      ...value,
      catalog: { ...value.catalog, lifecycles: [...value.catalog.lifecycles, next] },
      positions: { ...value.positions, ...autoPositions(next) },
    });
    setSelectedId(next.id);
  };
  return (
    <section
      className="space-y-4"
      aria-label="Task workflows"
      onKeyDown={(event) => {
        const target = event.target;
        if (
          target instanceof HTMLElement &&
          target.closest("input, textarea, select, [contenteditable=true], [role=combobox]")
        )
          return;
        if (!(event.metaKey || event.ctrlKey) || event.altKey) return;
        if (event.key.toLowerCase() === "z") {
          event.preventDefault();
          event.stopPropagation();
          if (event.shiftKey) history.redo();
          else history.undo();
        } else if (event.key.toLowerCase() === "y") {
          event.preventDefault();
          event.stopPropagation();
          history.redo();
        }
      }}
    >
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex min-w-0 items-center gap-2">
          {workflow && (
            <ActionTooltip label="All workflows">
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                aria-label="All workflows"
                onClick={() => setSelectedId(undefined)}
              >
                <ArrowLeft />
              </Button>
            </ActionTooltip>
          )}
          <div>
            <Heading level={3} variant="title">
              {workflow ? workflow.name || "Untitled workflow" : "Workflows"}
            </Heading>
            {!workflow && (
              <p className="mt-1 text-sm text-muted-foreground">
                Define statuses and rules, then assign a workflow to task types.
              </p>
            )}
          </div>
        </div>
        <div className="flex items-center gap-2">
          <div className="flex items-center gap-0.5" role="group" aria-label="Workflow history">
            <ActionTooltip label="Undo workflow change (⌘/Ctrl Z)">
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                aria-label="Undo workflow change"
                disabled={!history.canUndo}
                onClick={history.undo}
              >
                <Undo2 />
              </Button>
            </ActionTooltip>
            <ActionTooltip label="Redo workflow change (⌘/Ctrl Shift Z)">
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                aria-label="Redo workflow change"
                disabled={!history.canRedo}
                onClick={history.redo}
              >
                <Redo2 />
              </Button>
            </ActionTooltip>
          </div>
          {!workflow && (
            <Button type="button" size="sm" disabled={!value.canEdit} onClick={create}>
              <Plus />
              New workflow
            </Button>
          )}
        </div>
      </div>
      {!value.canEdit && (
        <p className="text-sm text-muted-foreground" role="status">
          You can view workflows. Project configuration changes are read-only.
        </p>
      )}
      {workflow && (
        <WorkflowEditor
          key={workflow.id}
          value={value}
          workflow={workflow}
          onChange={history.commit}
        />
      )}
      {!workflow && value.catalog.lifecycles.length > 0 && (
        <ul className="divide-y overflow-hidden rounded-xl border">
          {value.catalog.lifecycles.map((item) => {
            const usedBy = value.catalog.variants.filter(
              (variant) => variant.lifecycleId === item.id,
            );
            return (
              <li key={item.id}>
                <Button
                  type="button"
                  variant="row"
                  size="row"
                  onClick={() => setSelectedId(item.id)}
                  aria-label={`Open workflow ${item.name}`}
                >
                  <GitBranch className="size-4 text-muted-foreground" />
                  <span className="min-w-0 flex-1 py-2">
                    <span className="block truncate font-medium">
                      {item.name || "Untitled workflow"}
                    </span>
                    <span className="mt-1 block text-xs text-muted-foreground">
                      {item.states.filter((state) => !state.retired).length} statuses ·{" "}
                      {item.transitions === undefined ? "Unrestricted" : "Restricted"} ·{" "}
                      {usedBy.length
                        ? usedBy.map((variant) => variant.name).join(", ")
                        : "No task types assigned"}
                    </span>
                  </span>
                  <ArrowRight className="size-4 text-muted-foreground" />
                </Button>
              </li>
            );
          })}
        </ul>
      )}
      {!workflow && value.catalog.lifecycles.length === 0 && (
        <div className="flex flex-col items-center gap-4 rounded-xl border border-dashed p-8 text-center">
          <GitBranch className="size-8 text-muted-foreground" />
          <div>
            <Heading level={4} variant="title">
              Give tasks a clear path
            </Heading>
            <p className="mt-2 text-sm text-muted-foreground">
              Create a workflow with five native statuses. It is ready to assign and customize.
            </p>
          </div>
        </div>
      )}
    </section>
  );
}
