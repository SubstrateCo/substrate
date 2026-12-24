import { cn } from "cn";
import * as ResizablePrimitive from "react-resizable-panels";

function ResizablePanelGroup({
  flattenBelow,
  ...props
}: Omit<ResizablePrimitive.GroupProps, "className" | "style"> & {
  flattenBelow?: "md" | "lg";
}) {
  return (
    <ResizablePrimitive.Group
      data-slot="resizable-panel-group"
      {...props}
      className={cn(
        "flex h-full min-h-0 w-full min-w-0 flex-1 aria-[orientation=vertical]:flex-col",
        flattenBelow === "md" &&
          "max-md:contents! max-md:*:data-panel:*:contents! max-md:*:data-panel:contents!",
        flattenBelow === "lg" &&
          "max-lg:contents! max-lg:*:data-panel:*:contents! max-lg:*:data-panel:contents!",
      )}
      style={undefined}
    />
  );
}

function ResizablePanel({ ...props }: Omit<ResizablePrimitive.PanelProps, "className" | "style">) {
  return (
    <ResizablePrimitive.Panel
      data-slot="resizable-panel"
      {...props}
      className={undefined}
      style={undefined}
    />
  );
}

function ResizableHandle({
  visibleFrom,
  ...props
}: Omit<ResizablePrimitive.SeparatorProps, "className" | "style"> & {
  visibleFrom?: "md" | "lg";
}) {
  return (
    <ResizablePrimitive.Separator
      data-slot="resizable-handle"
      {...props}
      className={cn(
        "relative flex w-px items-center justify-center bg-border ring-offset-background select-none after:absolute after:inset-y-0 after:left-1/2 after:w-2.5 after:-translate-x-1/2 hover:bg-ring focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-hidden aria-[orientation=horizontal]:h-px aria-[orientation=horizontal]:w-full aria-[orientation=horizontal]:after:left-0 aria-[orientation=horizontal]:after:h-2.5 aria-[orientation=horizontal]:after:w-full aria-[orientation=horizontal]:after:translate-x-0 aria-[orientation=horizontal]:after:-translate-y-1/2",
        "lg:w-2 lg:bg-transparent lg:before:hidden lg:before:h-full lg:before:w-0.5 lg:before:bg-ring lg:hover:before:block lg:focus-visible:before:block lg:active:before:block",
        visibleFrom === "md" && "max-md:hidden",
        visibleFrom === "lg" && "max-lg:hidden",
      )}
      style={undefined}
    />
  );
}

export { ResizableHandle, ResizablePanel, ResizablePanelGroup };
