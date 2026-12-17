import * as React from "react";

import { buttonVariants } from "./button-variants";
import type { VariantProps } from "class-variance-authority";
import { cn } from "cn";
import { Slot } from "radix-ui";

type ButtonOnlyAttribute =
  | "type"
  | "disabled"
  | "form"
  | "formAction"
  | "formEncType"
  | "formMethod"
  | "formNoValidate"
  | "formTarget"
  | "name"
  | "value";

type NativeButtonProps = Omit<React.ComponentProps<"button">, "className" | "style"> &
  VariantProps<typeof buttonVariants> & { externalHref?: never; asChild?: boolean };

type ExternalButtonProps = Omit<
  React.ComponentProps<"a">,
  "className" | "style" | "href" | "target" | "rel" | ButtonOnlyAttribute
> &
  VariantProps<typeof buttonVariants> & {
    externalHref: string;
    asChild?: never;
  } & { [Key in ButtonOnlyAttribute]?: never };

function Button(button: ExternalButtonProps): React.JSX.Element;
function Button(button: NativeButtonProps): React.JSX.Element;
function Button(button: NativeButtonProps | ExternalButtonProps) {
  if (button.externalHref !== undefined) {
    const {
      externalHref,
      asChild: _asChild,
      variant = "default",
      size = "default",
      touchTarget,
      focusOnly,
      hitSlop,
      type: _type,
      disabled: _disabled,
      form: _form,
      formAction: _formAction,
      formEncType: _formEncType,
      formMethod: _formMethod,
      formNoValidate: _formNoValidate,
      formTarget: _formTarget,
      name: _name,
      value: _value,
      ...props
    } = button;

    return (
      <a
        data-slot="button"
        data-variant={variant}
        data-size={size}
        {...props}
        className={cn(
          "underline-offset-3 hover:underline",
          buttonVariants({ variant, size, touchTarget, focusOnly, hitSlop }),
        )}
        style={undefined}
        href={externalHref}
        target="_blank"
        rel="noopener noreferrer"
      />
    );
  }

  const {
    externalHref: _externalHref,
    variant = "default",
    size = "default",
    touchTarget,
    focusOnly,
    hitSlop,
    asChild = false,
    ...props
  } = button;
  const Comp = asChild ? Slot.Root : "button";

  return (
    <Comp
      data-slot="button"
      data-variant={variant}
      data-size={size}
      {...props}
      className={cn(buttonVariants({ variant, size, touchTarget, focusOnly, hitSlop }))}
      style={undefined}
    />
  );
}

export { Button };
