import { useId, type ComponentProps, type ReactNode } from "react";

import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";

export function LabeledField({
  id: providedId,
  label,
  hideLabel = false,
  labelAction,
  description,
  invalid = false,
  errors,
  errorMessage,
  layout,
  renderControl,
  children,
}: {
  id?: string;
  label: ReactNode;
  /** Keeps the label for assistive tech only, when a row title beside the control shows it. */
  hideLabel?: boolean;
  labelAction?: ReactNode;
  description?: ReactNode;
  invalid?: boolean;
  errors?: ComponentProps<typeof FieldError>["errors"];
  errorMessage?: ReactNode;
  layout?: ComponentProps<typeof Field>["layout"];
  renderControl: (props: {
    id: string;
    invalid: boolean;
    describedBy: string | undefined;
  }) => ReactNode;
  children?: ReactNode;
}) {
  const generatedId = useId();
  const id = providedId ?? generatedId;
  const hint = invalid ? undefined : description;
  let describedBy: string | undefined;
  if (invalid) describedBy = `${id}-error`;
  else if (hint) describedBy = `${id}-description`;
  const labelElement = <FieldLabel htmlFor={id}>{label}</FieldLabel>;
  const fieldLabel = hideLabel ? <div className="sr-only">{labelElement}</div> : labelElement;
  const control = renderControl({ id, invalid, describedBy });
  return (
    <Field data-invalid={invalid || undefined} layout={layout}>
      {labelAction ? (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <div className="order-1 grow">{fieldLabel}</div>
          <div className="order-3 w-full">{control}</div>
          <div className="order-2">{labelAction}</div>
        </div>
      ) : (
        <>
          {fieldLabel}
          {control}
        </>
      )}
      {invalid && (
        <FieldError id={describedBy} errors={errors}>
          {errorMessage}
        </FieldError>
      )}
      {hint && <FieldDescription id={describedBy}>{hint}</FieldDescription>}
      {children}
    </Field>
  );
}
