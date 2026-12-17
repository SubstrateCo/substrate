import { cn } from "cn";
import * as ResizablePrimitive from "react-resizable-panels";

function ResizablePanelGroup({
  className,
  ...props
}: Omit<ResizablePrimitive.GroupProps, "style">) {
  return (
    <ResizablePrimitive.Group
      data-slot="resizable-panel-group"
      className={cn("flex h-full w-full aria-[orientation=vertical]:flex-col", className)}
      {...props}
      style={undefined}
    />
  );
}

function ResizablePanel({ ...props }: Omit<ResizablePrimitive.PanelProps, "style">) {
  return <ResizablePrimitive.Panel data-slot="resizable-panel" {...props} style={undefined} />;
}

function ResizableHandle({
  className,
  ...props
}: Omit<ResizablePrimitive.SeparatorProps, "style">) {
  return (
    <ResizablePrimitive.Separator
      data-slot="resizable-handle"
      className={cn(
        "relative flex w-px items-center justify-center bg-border ring-offset-background select-none after:absolute after:inset-y-0 after:left-1/2 after:w-2.5 after:-translate-x-1/2 hover:bg-ring focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-hidden aria-[orientation=horizontal]:h-px aria-[orientation=horizontal]:w-full aria-[orientation=horizontal]:after:left-0 aria-[orientation=horizontal]:after:h-2.5 aria-[orientation=horizontal]:after:w-full aria-[orientation=horizontal]:after:translate-x-0 aria-[orientation=horizontal]:after:-translate-y-1/2",
        className,
      )}
      {...props}
      style={undefined}
    />
  );
}

export { ResizableHandle, ResizablePanel, ResizablePanelGroup };
