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
  itemClassName,
  ...select
}: Omit<ComponentProps<typeof Select>, "children" | "onValueChange"> & {
  options: readonly SelectOption<T>[];
  onChange: (value: T) => void;
  trigger?: ComponentProps<typeof SelectTrigger>;
  content?: ComponentProps<typeof SelectContent>;
  placeholder?: string;
  itemClassName?: string;
}) {
  return (
    <Select
      {...select}
      onValueChange={(next) => {
        const option = options.find((candidate) => candidate.value === next);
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
            value={option.value}
            disabled={option.disabled}
            className={itemClassName}
          >
            {option.icon}
            {option.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
