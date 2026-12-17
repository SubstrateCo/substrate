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

export function OptionSelect<T extends string>({
  options,
  onChange,
  trigger,
  content,
  placeholder,
  item,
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
  item?: Pick<ComponentProps<typeof SelectItem>, "wrap" | "touchTarget">;
}) {
  return (
    <Select
      {...select}
      value={value === undefined ? undefined : optionValue(value)}
      defaultValue={defaultValue === undefined ? undefined : optionValue(defaultValue)}
      onValueChange={(next) => {
        const option = options.find((candidate) => `value:${candidate.value}` === next);
        if (option) onChange(option.value);
      }}
    >
      <SelectTrigger {...trigger}>
        {trigger?.children ?? <SelectValue placeholder={placeholder} />}
      </SelectTrigger>
      <SelectContent {...content}>
        {options.map((option) => (
          <SelectItem
            key={option.value}
            value={`value:${option.value}`}
            disabled={option.disabled}
            {...item}
          >
            {option.icon}
            {option.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );

  function optionValue(next: string | null) {
    // Radix reserves "" for a placeholder. Prefix every choice to avoid sentinel collisions.
    return options.some((option) => option.value === next) ? `value:${next}` : "";
  }
}
