import { cn } from "cn";
import { Loader2Icon } from "lucide-react";

function Spinner(props: Omit<React.ComponentProps<"svg">, "className" | "style">) {
  return (
    <Loader2Icon
      role="status"
      aria-label="Loading"
      {...props}
      data-slot="spinner"
      className={cn("size-4 animate-spin motion-reduce:animate-none")}
      style={undefined}
    />
  );
}

export { Spinner };
