import type { ComponentProps, ReactNode } from "react";

import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

export type SelectOption<T extends string> = {
  value: T;
  label: ReactNode;
  icon?: ReactNode;
  disabled?: boolean;
};

// Radix reserves "" for a placeholder. Prefix every choice to avoid sentinel collisions.
function optionValue(option: SelectOption<string>) {
  return `value:${option.value}`;
}

export function OptionSelect<T extends string>({
  options,
  onChange,
  trigger,
  content,
  placeholder,
  value,
  defaultValue,
  ...select
}: Omit<ComponentProps<typeof Select>, "children" | "onValueChange" | "value"> & {
  value?: string | null;
  options: readonly SelectOption<T>[];
  onChange: (value: T) => void;
  trigger?: ComponentProps<typeof SelectTrigger>;
  content?: ComponentProps<typeof SelectContent>;
  placeholder?: string;
}) {
  function selectValue(next: string | null | undefined) {
    if (next === undefined) return undefined;
    const option = options.find((candidate) => candidate.value === next);
    return option ? optionValue(option) : "";
  }

  return (
    <Select
      {...select}
      value={selectValue(value)}
      defaultValue={selectValue(defaultValue)}
      onValueChange={(next) => {
        const option = options.find((candidate) => optionValue(candidate) === next);
        if (option) onChange(option.value);
      }}
    >
      <SelectTrigger {...trigger}>
        {trigger?.children ?? <SelectValue placeholder={placeholder} />}
      </SelectTrigger>
      <SelectContent {...content}>
        {options.map((option) => (
          <SelectItem key={option.value} value={optionValue(option)} disabled={option.disabled}>
            {option.icon}
            {option.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
