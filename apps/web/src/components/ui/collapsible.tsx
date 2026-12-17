import { cn } from "cn";
import { Collapsible as CollapsiblePrimitive } from "radix-ui";

function Collapsible({
  ...props
}: Omit<React.ComponentProps<typeof CollapsiblePrimitive.Root>, "className" | "style">) {
  return (
    <CollapsiblePrimitive.Root
      data-slot="collapsible"
      {...props}
      className={undefined}
      style={undefined}
    />
  );
}

function CollapsibleTrigger({
  ...props
}: Omit<
  React.ComponentProps<typeof CollapsiblePrimitive.CollapsibleTrigger>,
  "className" | "style"
>) {
  return (
    <CollapsiblePrimitive.CollapsibleTrigger
      data-slot="collapsible-trigger"
      {...props}
      className={undefined}
      style={undefined}
    />
  );
}

function CollapsibleContent({
  className,
  ...props
}: Omit<React.ComponentProps<typeof CollapsiblePrimitive.CollapsibleContent>, "style">) {
  return (
    <CollapsiblePrimitive.CollapsibleContent
      data-slot="collapsible-content"
      className={cn(
        "overflow-hidden data-[state=closed]:animate-collapsible-up data-[state=open]:animate-collapsible-down",
        className,
      )}
      {...props}
      style={undefined}
    />
  );
}

export { Collapsible, CollapsibleTrigger, CollapsibleContent };
