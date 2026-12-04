import { OptionSelect, type SelectOption } from "@/components/forms/option-select";
import { NotSet } from "@/components/layout/record-section";

export function SelectProperty<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: readonly SelectOption<T>[];
  onChange?: (value: T) => void;
}) {
  const selected = options.find((option) => option.value === value);
  if (!onChange)
    return selected ? (
      <span className="flex items-center gap-2">
        {selected.icon}
        {selected.label}
      </span>
    ) : (
      <NotSet />
    );
  return (
    <OptionSelect
      value={value}
      options={options}
      onChange={(next) => {
        if (next !== value) onChange(next);
      }}
      trigger={{
        variant: "ghost",
        size: "sm",
        "aria-label": label,
        className: "-ml-2.5 max-w-full min-w-0",
      }}
      content={{ position: "popper", align: "start", className: "min-w-44" }}
    />
  );
}
