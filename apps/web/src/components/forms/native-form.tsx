import {
  createContext,
  useContext,
  type ChangeEventHandler,
  type ComponentProps,
  type ReactNode,
} from "react";

import { LabeledField } from "./labeled-field";
import { useNativeValidation } from "./use-native-validation";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";

const NativeValidation = createContext<ReturnType<typeof useNativeValidation> | null>(null);

export function NativeValidationScope({
  validation,
  children,
}: {
  validation: ReturnType<typeof useNativeValidation>;
  children: ReactNode;
}) {
  return <NativeValidation.Provider value={validation}>{children}</NativeValidation.Provider>;
}

export function NativeForm({
  pending,
  onSubmit,
  children,
}: {
  pending: boolean;
  onSubmit: (form: FormData) => void;
  children: ReactNode;
}) {
  const validation = useNativeValidation();
  return (
    <NativeValidationScope validation={validation}>
      <form
        className="flex flex-col gap-4"
        onInvalidCapture={validation.onInvalid}
        onInput={validation.onInput}
        onSubmit={(event) => {
          event.preventDefault();
          if (pending) return;
          onSubmit(new FormData(event.currentTarget));
        }}
      >
        {children}
      </form>
    </NativeValidationScope>
  );
}

type ControlProps = Omit<
  ComponentProps<typeof Input> & ComponentProps<typeof Textarea>,
  "id" | "onChange" | "aria-invalid" | "aria-describedby" | "required"
> &
  ({ multiline: true } | { multiline?: false });

type MissingValue =
  | { required: true; missingMessage: string }
  | { required?: false; missingMessage?: undefined };

export function NativeField({
  id,
  label,
  description,
  missingMessage,
  required,
  labelAction,
  multiline = false,
  onChange,
  ...props
}: ControlProps &
  MissingValue & {
    id: string;
    label: string;
    description?: ReactNode;
    labelAction?: ReactNode;
    onChange?: ChangeEventHandler<HTMLInputElement | HTMLTextAreaElement>;
  }) {
  const validation = useContext(NativeValidation);
  if (!validation) throw new Error("NativeField must be inside NativeForm.");
  const error = validation.errors[id];
  return (
    <LabeledField
      id={id}
      label={label}
      labelAction={labelAction}
      description={description}
      invalid={Boolean(error)}
      errorMessage={error}
      renderControl={({ id: controlId, invalid, describedBy }) => {
        const control = {
          ...props,
          id: controlId,
          required,
          onChange,
          "data-missing-message": missingMessage,
          "aria-invalid": invalid || undefined,
          "aria-describedby": describedBy,
        };
        return multiline ? <Textarea {...control} /> : <Input {...control} />;
      }}
    />
  );
}

export function EmailField({
  defaultValue,
  autoFocus,
}: {
  defaultValue?: string;
  autoFocus?: boolean;
}) {
  return (
    <NativeField
      id="email"
      name="email"
      label="Email"
      type="email"
      autoComplete="email"
      defaultValue={defaultValue}
      autoFocus={autoFocus}
      required
      missingMessage="Enter your email address."
    />
  );
}
