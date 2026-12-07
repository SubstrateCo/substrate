import { View } from "react-native";

import { useReducedMotion } from "@/components/motion/reduced-motion";
import { cn } from "@/lib/utils";

function Skeleton({
  className,
  ...props
}: React.ComponentProps<typeof View> & React.RefAttributes<View>) {
  const reduced = useReducedMotion();
  return (
    <View
      className={cn("bg-accent rounded-md", !reduced && "animate-pulse", className)}
      {...props}
    />
  );
}

export { Skeleton };
