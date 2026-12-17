import { useMemo } from "react";

import { Label } from "@/components/ui/label";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "cn";

function FieldSet(props: Omit<React.ComponentProps<"fieldset">, "className" | "style">) {
  return (
    <fieldset
      data-slot="field-set"
      {...props}
      className="flex min-w-0 flex-col gap-4 has-[>[data-slot=checkbox-group]]:gap-3 has-[>[data-slot=radio-group]]:gap-3"
      style={undefined}
    />
  );
}

function FieldLegend(props: Omit<React.ComponentProps<"legend">, "className" | "style">) {
  return (
    <legend
      data-slot="field-legend"
      {...props}
      className="mb-1.5 text-sm font-medium"
      style={undefined}
    />
  );
}

const fieldVariants = cva("group/field flex w-full gap-2", {
  variants: {
    orientation: {
      vertical: "flex-col *:w-full [&>.sr-only]:w-auto",
      horizontal:
        "flex-row items-center has-[>[data-slot=field-content]]:items-start *:data-[slot=field-label]:flex-auto has-[>[data-slot=field-content]]:[&>[role=checkbox],[role=radio]]:mt-px",
    },
    touchTarget: {
      medium: "[@media(pointer:coarse)]:min-h-11",
    },
    layout: {
      default: "",
      "responsive-subgrid": "min-w-0 @2xl:row-span-3 @2xl:grid @2xl:grid-rows-subgrid",
    },
  },
  defaultVariants: {
    orientation: "vertical",
    layout: "default",
  },
});

function Field({
  orientation = "vertical",
  touchTarget,
  layout = "default",
  ...props
}: Omit<React.ComponentProps<"div">, "className" | "style"> & VariantProps<typeof fieldVariants>) {
  return (
    <div
      role="group"
      data-slot="field"
      data-orientation={orientation}
      {...props}
      className={fieldVariants({ orientation, touchTarget, layout })}
      style={undefined}
    />
  );
}

function FieldContent(props: Omit<React.ComponentProps<"div">, "className" | "style">) {
  return (
    <div
      data-slot="field-content"
      {...props}
      className="group/field-content flex min-w-0 flex-1 flex-col gap-0.5 leading-snug"
      style={undefined}
    />
  );
}

function FieldLabel(props: Omit<React.ComponentProps<typeof Label>, "variant">) {
  return <Label {...props} data-slot="field-label" variant="field" />;
}

function FieldDescription(props: Omit<React.ComponentProps<"p">, "className" | "style">) {
  return (
    <p
      {...props}
      data-slot="field-description"
      className={cn(
        "text-left text-sm leading-normal font-normal text-muted-foreground group-has-data-horizontal/field:text-balance",
        "last:mt-0 nth-last-2:-mt-1",
        "[&>a]:underline [&>a]:underline-offset-4 [&>a:hover]:text-primary",
      )}
      style={undefined}
    />
  );
}

function FieldError({
  children,
  errors,
  ...props
}: Omit<React.ComponentProps<"div">, "className" | "style"> & {
  errors?: Array<{ message?: string } | undefined>;
}) {
  const content = useMemo(() => {
    if (children) {
      return children;
    }

    if (!errors?.length) {
      return null;
    }

    const uniqueErrors = [...new Map(errors.map((error) => [error?.message, error])).values()];

    if (uniqueErrors.length == 1) {
      return uniqueErrors[0]?.message;
    }

    return (
      <ul className="ml-4 flex list-disc flex-col gap-1">
        {uniqueErrors.map(
          (error) => error?.message && <li key={error.message}>{error.message}</li>,
        )}
      </ul>
    );
  }, [children, errors]);

  if (!content) {
    return null;
  }

  return (
    <div
      role="alert"
      data-slot="field-error"
      {...props}
      className="text-sm font-normal text-destructive"
      style={undefined}
    >
      {content}
    </div>
  );
}

export { Field, FieldLabel, FieldLegend, FieldDescription, FieldError, FieldSet, FieldContent };
