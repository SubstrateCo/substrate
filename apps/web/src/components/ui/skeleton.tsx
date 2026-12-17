import { cn } from "cn";

function Skeleton({ className, ...props }: Omit<React.ComponentProps<"div">, "style">) {
  return (
    <div
      data-slot="skeleton"
      className={cn("animate-pulse rounded-md bg-muted motion-reduce:animate-none", className)}
      {...props}
      style={undefined}
    />
  );
}

export { Skeleton };
