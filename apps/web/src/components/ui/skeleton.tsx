import { useDecorativeMotion } from "./use-decorative-motion";
import { cn } from "cn";

function Skeleton(props: Omit<React.ComponentProps<"div">, "className" | "style">) {
  const animate = useDecorativeMotion();
  return (
    <div
      {...props}
      data-slot="skeleton"
      className={cn("h-full w-full rounded-md bg-muted", animate && "motion-safe:animate-pulse")}
      style={undefined}
    />
  );
}

export { Skeleton };
