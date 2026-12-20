import type { CSSProperties } from "react";

export function statusColorStyle(color?: string): CSSProperties {
  const style: CSSProperties & { "--workflow-status-color": string } = {
    "--workflow-status-color": color ?? "var(--muted-foreground)",
  };
  return style;
}
