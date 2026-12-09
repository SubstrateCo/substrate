import { ViewOptionControl, type ViewOption } from "./view-option-control";
import { ArrowUpDown } from "lucide-react";

export function SortControl<Value extends string>(props: {
  options: readonly ViewOption<Value>[];
  value: Value;
  onValueChange: (value: Value) => void;
  iconOnly?: boolean;
}) {
  return <ViewOptionControl label="Sort" icon={ArrowUpDown} {...props} />;
}
