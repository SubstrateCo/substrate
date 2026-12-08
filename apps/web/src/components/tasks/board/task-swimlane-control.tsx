import { taskSwimlaneOptions, type TaskSwimlane } from "./task-swimlanes";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Rows3 } from "lucide-react";

export function TaskSwimlaneControl({
  value,
  onChange,
}: {
  value: TaskSwimlane;
  onChange: (value: TaskSwimlane) => void;
}) {
  const current = taskSwimlaneOptions.find((option) => option.value === value);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="outline" size="sm" aria-label={`Swimlanes: ${current?.label}`}>
          <Rows3 aria-hidden="true" />
          Swimlanes: {current?.label}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuRadioGroup
          value={value}
          onValueChange={(next) => {
            const chosen = taskSwimlaneOptions.find((option) => option.value === next);
            if (chosen) onChange(chosen.value);
          }}
        >
          {taskSwimlaneOptions.map((option) => (
            <DropdownMenuRadioItem key={option.value} value={option.value}>
              {option.label}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
