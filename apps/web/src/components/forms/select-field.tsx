import type { ReactNode } from "react";

import { LabeledField } from "./labeled-field";
import { OptionSelect } from "./option-select";

type Option<T extends string> = { value: T; label: string; icon?: ReactNode };

export function SelectField<T extends string>({
  label,
  hideLabel = false,
  value,
  onChange,
  options,
  errors = [],
  disabled,
  onBlur,
}: {
  label: string;
  /** Keeps the label for assistive tech only, when a row title beside the control shows it. */
  hideLabel?: boolean;
  value: T;
  onChange: (value: T) => void;
  options: Option<NoInfer<T>>[];
  errors?: ({ message?: string } | undefined)[];
  disabled?: boolean;
  onBlur?: () => void;
}) {
  return (
    <div className="min-w-0">
      <LabeledField
        label={label}
        hideLabel={hideLabel}
        invalid={errors.length > 0}
        errors={errors}
        renderControl={({ id, invalid, describedBy }) => (
          <OptionSelect
            value={value}
            disabled={disabled}
            options={options}
            onChange={onChange}
            trigger={{
              id,
              width: "fill",
              onBlur,
              "aria-invalid": invalid,
              "aria-describedby": describedBy,
            }}
            content={{
              position: "popper",
              align: "start",
              width: "trigger",
              wrap: true,
            }}
          />
        )}
      />
    </div>
  );
}
