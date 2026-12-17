import { OptionSelect } from "@/components/forms/option-select";
import { Button } from "@/components/ui/button";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";

export function CapabilityPicker({
  id,
  name,
  description,
  required,
  value,
  options,
  loading,
  disabled,
  onChange,
  onAdd,
}: {
  id: string;
  name: string;
  description: string;
  required: boolean;
  value: string;
  options: { value: string; label: string; disabled?: boolean }[];
  loading: boolean;
  disabled: boolean;
  onChange: (value: string) => void;
  onAdd?: () => void;
}) {
  return (
    <Field>
      <FieldLabel htmlFor={id}>
        {name} · {required ? "Required" : "Optional"}
      </FieldLabel>
      <FieldDescription>{description}</FieldDescription>
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <div className="min-w-0 flex-1">
          <OptionSelect
            value={value}
            disabled={disabled || loading}
            trigger={{ id }}
            placeholder={loading ? "Loading connections…" : "Choose connection"}
            options={options}
            onChange={onChange}
          />
        </div>
        {onAdd && (
          <Button type="button" variant="outline" disabled={disabled} onClick={onAdd}>
            Add personal connection
          </Button>
        )}
      </div>
    </Field>
  );
}
