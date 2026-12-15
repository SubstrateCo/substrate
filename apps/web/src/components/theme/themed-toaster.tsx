import type { ComponentProps } from "react";

import { useTheme } from "@/components/theme/theme-context";
import { Toaster } from "@/components/ui/sonner";

export function ThemedToaster(props: ComponentProps<typeof Toaster>) {
  const { resolvedTheme } = useTheme();
  return <Toaster theme={resolvedTheme} {...props} />;
}
