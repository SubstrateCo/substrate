import type { ProjectLabel } from "@substrate/contracts/tasks/labels";

import { useMemo } from "react";

export function useTaskLabels(labels?: readonly ProjectLabel[]) {
  return useMemo(() => {
    if (!labels?.length) return;
    const byId = new Map(labels.map((label, index) => [label.id, { label, index }]));
    return (ids?: readonly string[]) => {
      if (!ids?.length) return;
      const selected = [];
      for (const id of new Set(ids)) {
        const entry = byId.get(id);
        if (entry) selected.push(entry);
      }
      return selected.sort((a, b) => a.index - b.index).map(({ label }) => label);
    };
  }, [labels]);
}
