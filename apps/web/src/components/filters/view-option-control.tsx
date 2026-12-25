import { FilterControlShell } from "./filter-control-shell";
import { ActionTooltip } from "@/components/feedback/actions/action-tooltip";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Pressable } from "@/components/ui/pressable";
import { Separator } from "@/components/ui/separator";
import { ArrowUpDown, type LucideIcon } from "lucide-react";

export type ViewOption<Value extends string> = { value: Value; label: string };

export function ViewOptionControl<Value extends string>({
  label,
  icon: Icon,
  options,
  value,
  onValueChange,
  iconOnly = false,
}: {
  label: string;
  icon: LucideIcon;
  options: readonly ViewOption<Value>[];
  value: Value;
  onValueChange: (value: Value) => void;
  iconOnly?: boolean;
}) {
  const current = options.find((option) => option.value === value);
  const accessibleLabel = `${label}: ${current?.label ?? "Unknown"}`;
  return (
    <DropdownMenu>
      {iconOnly ? (
        <ActionTooltip label={accessibleLabel}>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="icon-sm" aria-label={accessibleLabel}>
              <Icon aria-hidden="true" />
            </Button>
          </DropdownMenuTrigger>
        </ActionTooltip>
      ) : (
        <span className="grid max-w-full min-w-0 shrink-0 grid-cols-1 rounded-md bg-card">
          <DropdownMenuTrigger asChild>
            {/* oxlint-disable-next-line deslop/no-shape-in-symbol-names -- focusShape selects the approved focus-ring geometry policy. */}
            <Pressable aria-label={accessibleLabel} variant="segment" focusShape="control">
              <FilterControlShell className="bg-transparent">
                <span className="flex items-center gap-1 px-2 text-muted-foreground">
                  <Icon aria-hidden="true" className="size-3.5" />
                  {label}
                </span>
                <Separator orientation="vertical" asChild>
                  <span />
                </Separator>
                <span className="flex items-center px-2 font-medium">
                  {current?.label ?? "Unknown"}
                </span>
              </FilterControlShell>
            </Pressable>
          </DropdownMenuTrigger>
        </span>
      )}
      <DropdownMenuContent align="end" collisionPadding={8}>
        <DropdownMenuRadioGroup
          value={value}
          onValueChange={(next) => {
            const chosen = options.find((option) => option.value === next);
            if (chosen) onValueChange(chosen.value);
          }}
        >
          {options.map((option) => (
            <DropdownMenuRadioItem key={option.value} value={option.value}>
              {option.label}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export function SortControl<Value extends string>(props: {
  options: readonly ViewOption<Value>[];
  value: Value;
  onValueChange: (value: Value) => void;
  iconOnly?: boolean;
}) {
  return <ViewOptionControl label="Sort" icon={ArrowUpDown} {...props} />;
}
