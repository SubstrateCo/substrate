import type { ProjectLabel } from "@substrate/contracts/tasks/labels";

import { TaskLabels, TaskLabel } from "./task-labels";
import { NotSet } from "@/components/layout/record-section";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuItem,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Check, Plus } from "lucide-react";

export function TaskLabelPicker({
  labels,
  value = [],
  onChange,
  disabled,
}: {
  labels: readonly ProjectLabel[];
  value?: readonly string[];
  onChange?: (ids: string[]) => void;
  disabled?: boolean;
}) {
  if (!onChange) return value.length ? <TaskLabels labels={labels} labelIds={value} /> : <NotSet />;
  return (
    <DropdownMenu>
      <span className="-ml-2.5 inline-grid max-w-full min-w-0 grid-cols-1">
        <DropdownMenuTrigger asChild>
          <Button type="button" variant="property" disabled={disabled} aria-label="Edit labels">
            {value.length ? (
              <TaskLabels labels={labels} labelIds={value} />
            ) : (
              <>
                <Plus aria-hidden="true" />
                Add labels
              </>
            )}
          </Button>
        </DropdownMenuTrigger>
      </span>
      <DropdownMenuContent align="start">
        <DropdownMenuLabel>
          {labels.length ? "Project labels" : "Create labels in project settings"}
        </DropdownMenuLabel>
        {labels.map((label) => (
          <DropdownMenuItem
            key={label.id}
            role="menuitemcheckbox"
            aria-checked={value.includes(label.id)}
            onSelect={(event) => {
              event.preventDefault();
              onChange(
                value.includes(label.id)
                  ? value.filter((id) => id !== label.id)
                  : [...value, label.id],
              );
            }}
          >
            <TaskLabel label={label} />
            {value.includes(label.id) && <Check aria-hidden="true" />}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
