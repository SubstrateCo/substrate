import type { ProjectTaskConfiguration } from "@substrate/contracts/tasks/configuration";

import { useState } from "react";

import { restoreWorkflowSnapshot, workflowSnapshot, type WorkflowSnapshot } from "./workflow-model";

export function useWorkflowHistory(
  value: ProjectTaskConfiguration,
  onChange: (value: ProjectTaskConfiguration) => void,
) {
  const current = JSON.stringify(workflowSnapshot(value));
  const [history, setHistory] = useState<{
    past: WorkflowSnapshot[];
    future: WorkflowSnapshot[];
    last: string;
    revision: number;
  }>({
    past: [],
    future: [],
    last: JSON.stringify(workflowSnapshot(value)),
    revision: value.revision,
  });
  if (history.last !== current || history.revision !== value.revision) {
    setHistory({ past: [], future: [], last: current, revision: value.revision });
  }
  const emit = (
    next: ProjectTaskConfiguration,
    past: WorkflowSnapshot[],
    future: WorkflowSnapshot[],
  ) => {
    setHistory({
      past,
      future,
      last: JSON.stringify(workflowSnapshot(next)),
      revision: value.revision,
    });
    onChange(next);
  };
  const commit = (next: ProjectTaskConfiguration) => {
    if (
      !value.canEdit ||
      JSON.stringify(workflowSnapshot(next)) === JSON.stringify(workflowSnapshot(value))
    )
      return;
    emit(next, [...history.past.slice(-99), workflowSnapshot(value)], []);
  };
  const undo = () => {
    if (!value.canEdit) return;
    const snapshot = history.past.at(-1);
    if (!snapshot) return;
    emit(restoreWorkflowSnapshot(value, snapshot), history.past.slice(0, -1), [
      ...history.future,
      workflowSnapshot(value),
    ]);
  };
  const redo = () => {
    if (!value.canEdit) return;
    const snapshot = history.future.at(-1);
    if (!snapshot) return;
    emit(
      restoreWorkflowSnapshot(value, snapshot),
      [...history.past, workflowSnapshot(value)],
      history.future.slice(0, -1),
    );
  };
  return {
    commit,
    undo,
    redo,
    canUndo: value.canEdit && history.past.length > 0,
    canRedo: value.canEdit && history.future.length > 0,
  };
}
