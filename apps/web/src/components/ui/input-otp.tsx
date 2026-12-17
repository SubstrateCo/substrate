import * as React from "react";

import { cn } from "cn";
import { OTPInput, OTPInputContext } from "input-otp";
import { MinusIcon } from "lucide-react";

type InputOTPProps<T = React.ComponentProps<typeof OTPInput>> = T extends unknown
  ? Omit<T, "className" | "style" | "containerClassName">
  : never;

function InputOTP(props: InputOTPProps) {
  return (
    <OTPInput
      data-slot="input-otp"
      spellCheck={false}
      {...props}
      containerClassName="flex items-center has-disabled:opacity-50"
      className="disabled:cursor-not-allowed"
      style={undefined}
    />
  );
}

function InputOTPGroup(props: Omit<React.ComponentProps<"div">, "className" | "style">) {
  return (
    <div
      data-slot="input-otp-group"
      {...props}
      className={cn(
        "flex items-center rounded-lg has-aria-invalid:border-destructive has-aria-invalid:ring-3 has-aria-invalid:ring-destructive/20 dark:has-aria-invalid:ring-destructive/40",
      )}
      style={undefined}
    />
  );
}

function InputOTPSlot({
  index,
  ...props
}: Omit<React.ComponentProps<"div">, "className" | "style"> & {
  index: number;
}) {
  const inputOTPContext = React.useContext(OTPInputContext);
  const { char, hasFakeCaret, isActive } = inputOTPContext.slots[index] ?? {};

  return (
    <div
      data-slot="input-otp-slot"
      data-active={isActive}
      {...props}
      className={cn(
        "relative flex size-8 items-center justify-center border-y border-r border-input text-sm transition-colors outline-none first:rounded-l-lg first:border-l last:rounded-r-lg aria-invalid:border-destructive data-[active=true]:z-10 data-[active=true]:border-ring data-[active=true]:ring-3 data-[active=true]:ring-ring/50 data-[active=true]:aria-invalid:border-destructive data-[active=true]:aria-invalid:ring-destructive/20 dark:bg-input/30 dark:data-[active=true]:aria-invalid:ring-destructive/40",
      )}
      style={undefined}
    >
      {char}
      {hasFakeCaret && (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
          <div className="h-4 w-px animate-caret-blink bg-foreground duration-1000" />
        </div>
      )}
    </div>
  );
}

function InputOTPSeparator(props: Omit<React.ComponentProps<"div">, "className" | "style">) {
  return (
    <div
      data-slot="input-otp-separator"
      role="separator"
      {...props}
      className="flex items-center [&_svg:not([class*='size-'])]:size-4"
      style={undefined}
    >
      <MinusIcon />
    </div>
  );
}

export { InputOTP, InputOTPGroup, InputOTPSlot, InputOTPSeparator };
