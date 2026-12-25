import { cn } from "cn";
import { Label as LabelPrimitive } from "radix-ui";

function Field(props: Omit<React.ComponentProps<"div">, "className" | "style">) {
  return (
    <div
      role="group"
      data-slot="field"
      data-orientation="vertical"
      {...props}
      className="group/field flex w-full flex-col gap-2 *:w-full [&>.sr-only]:w-auto"
      style={undefined}
    />
  );
}

function FieldLabel(
  props: Omit<React.ComponentProps<typeof LabelPrimitive.Root>, "className" | "style">,
) {
  return (
    <LabelPrimitive.Root
      {...props}
      data-slot="field-label"
      className={cn(
        "flex items-center gap-2 text-sm leading-none font-medium select-none group-data-[disabled=true]:pointer-events-none group-data-[disabled=true]:opacity-50 peer-disabled:cursor-not-allowed peer-disabled:opacity-50",
        "group/field-label peer/field-label flex w-fit gap-2 leading-snug group-data-[disabled=true]/field:opacity-50 has-data-checked:border-ring has-data-checked:bg-row-selected has-[>[data-slot=field]]:rounded-lg has-[>[data-slot=field]]:border has-[>[data-slot=field]]:not-has-[:disabled,[data-disabled]]:hover:bg-row-hover has-[>[data-slot=field]]:has-focus-visible:border-ring has-[>[data-slot=field]]:has-focus-visible:ring-3 has-[>[data-slot=field]]:has-focus-visible:ring-ring/50 *:data-[slot=field]:p-2.5",
        "has-[>[data-slot=field]]:w-full has-[>[data-slot=field]]:flex-col",
      )}
      style={undefined}
    />
  );
}

function FieldDescription(props: Omit<React.ComponentProps<"p">, "className" | "style">) {
  return (
    <p
      data-slot="field-description"
      {...props}
      className={cn(
        "text-left text-sm leading-normal font-normal text-muted-foreground group-has-data-horizontal/field:text-balance",
        "last:mt-0 nth-last-2:-mt-1",
        "[&>a]:underline [&>a]:underline-offset-4 [&>a:hover]:text-primary",
      )}
      style={undefined}
    />
  );
}

function FieldError(props: Omit<React.ComponentProps<"div">, "className" | "style">) {
  return (
    <div
      role="alert"
      data-slot="field-error"
      {...props}
      className="text-sm font-normal text-destructive"
      style={undefined}
    />
  );
}

export { Field, FieldLabel, FieldDescription, FieldError };
