import { useId } from "react";

import type { CatalogProps } from "./types";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { Textarea } from "@/components/ui/textarea";
import { useBoundProp } from "@json-render/react";

const buttonVariants = {
  primary: "default",
  secondary: "outline",
  ghost: "ghost",
  danger: "destructive",
} as const;

export function ButtonView({ element, emit, loading }: CatalogProps<"Button">) {
  const { label, variant = "primary", disabled } = element.props;
  return (
    <Button
      size="sm"
      variant={buttonVariants[variant]}
      disabled={disabled || loading}
      onClick={() => emit("press")}
    >
      {label}
    </Button>
  );
}

export function TextInputView({ element, bindings, emit }: CatalogProps<"TextInput">) {
  const id = useId();
  const { label, placeholder, multiline } = element.props;
  const [value, setValue] = useBoundProp(element.props.value, bindings?.value);
  return (
    <div className="grid min-w-0 gap-2">
      <Label htmlFor={id}>{label}</Label>
      {multiline ? (
        <Textarea
          id={id}
          placeholder={placeholder}
          value={value ?? ""}
          onChange={(event) => setValue(event.target.value)}
        />
      ) : (
        <Input
          id={id}
          placeholder={placeholder}
          value={value ?? ""}
          onChange={(event) => setValue(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.nativeEvent.isComposing) emit("submit");
          }}
        />
      )}
    </div>
  );
}

export function SelectView({ element, bindings, emit }: CatalogProps<"Select">) {
  const id = useId();
  const { label, options } = element.props;
  const [value, setValue] = useBoundProp(element.props.value, bindings?.value);
  return (
    <div className="grid min-w-0 gap-2">
      <Label htmlFor={id}>{label}</Label>
      <NativeSelect
        id={id}
        value={value ?? ""}
        onChange={(event) => {
          setValue(event.target.value);
          emit("change");
        }}
      >
        {value === undefined && <NativeSelectOption value="">Choose…</NativeSelectOption>}
        {options.map((option) => (
          <NativeSelectOption key={option.value} value={option.value}>
            {option.label}
          </NativeSelectOption>
        ))}
      </NativeSelect>
    </div>
  );
}

export function CheckboxView({ element, bindings, emit }: CatalogProps<"Checkbox">) {
  const id = useId();
  const [checked, setChecked] = useBoundProp(element.props.checked, bindings?.checked);
  return (
    <div className="flex min-w-0 items-center gap-2">
      <Checkbox
        id={id}
        checked={checked ?? false}
        onCheckedChange={(next) => {
          setChecked(next === true);
          emit("change");
        }}
      />
      <Label htmlFor={id}>{element.props.label}</Label>
    </div>
  );
}
