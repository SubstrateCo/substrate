import { useMemo } from "react";

import { Label } from "@/components/ui/label";
import { cn } from "cn";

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

function FieldLabel(props: Omit<React.ComponentProps<typeof Label>, "variant">) {
  return <Label {...props} data-slot="field-label" variant="field" />;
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

export { Field, FieldLabel, FieldDescription, FieldError };
