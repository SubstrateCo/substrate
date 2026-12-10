import { taskSwimlaneOptions, type TaskSwimlane } from "./task-swimlanes";
import { ViewOptionControl } from "@/components/filters";
import { Rows3 } from "lucide-react";

export function TaskSwimlaneControl({
  value,
  onChange,
  iconOnly = false,
}: {
  value: TaskSwimlane;
  onChange: (value: TaskSwimlane) => void;
  iconOnly?: boolean;
}) {
  return (
    <ViewOptionControl
      label="Swimlanes"
      icon={Rows3}
      options={taskSwimlaneOptions}
      value={value}
      onValueChange={onChange}
      iconOnly={iconOnly}
    />
  );
}
