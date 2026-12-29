import type { ProjectTaskConfiguration } from "@substrate/contracts/tasks/configuration";

import { deepEqual } from "@tanstack/react-router";

import { useState } from "react";

import { restoreWorkflowSnapshot, workflowSnapshot, type WorkflowSnapshot } from "./workflow-model";

export function useWorkflowHistory(
  value: ProjectTaskConfiguration,
  onChange: (value: ProjectTaskConfiguration) => void,
) {
  const current = workflowSnapshot(value);
  const [history, setHistory] = useState<{
    past: WorkflowSnapshot[];
    future: WorkflowSnapshot[];
    last: WorkflowSnapshot;
    revision: number;
  }>({
    past: [],
    future: [],
    last: current,
    revision: value.revision,
  });
  if (history.revision !== value.revision || !deepEqual(history.last, current)) {
    setHistory({ past: [], future: [], last: current, revision: value.revision });
  }
  const emit = (
    next: ProjectTaskConfiguration,
    past: WorkflowSnapshot[],
    future: WorkflowSnapshot[],
    last = workflowSnapshot(next),
  ) => {
    setHistory({ past, future, last, revision: value.revision });
    onChange(next);
  };
  const commit = (next: ProjectTaskConfiguration) => {
    if (!value.canEdit) return;
    const last = workflowSnapshot(next);
    if (deepEqual(last, current)) return;
    emit(next, [...history.past.slice(-99), current], [], last);
  };
  const undo = () => {
    if (!value.canEdit) return;
    const snapshot = history.past.at(-1);
    if (!snapshot) return;
    emit(restoreWorkflowSnapshot(value, snapshot), history.past.slice(0, -1), [
      ...history.future,
      current,
    ]);
  };
  const redo = () => {
    if (!value.canEdit) return;
    const snapshot = history.future.at(-1);
    if (!snapshot) return;
    emit(
      restoreWorkflowSnapshot(value, snapshot),
      [...history.past, current],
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
