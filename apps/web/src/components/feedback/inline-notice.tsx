import type { ReactNode } from "react";

import { Alert, AlertDescription } from "@/components/ui/alert";
import type { LucideIcon } from "lucide-react";

export function InlineNotice({
  icon: Icon,
  tone = "neutral",
  action,
  error,
  children,
}: {
  icon: LucideIcon;
  tone?: "neutral" | "warning";
  action?: ReactNode;
  error?: ReactNode;
  children: ReactNode;
}) {
  return (
    <Alert role={tone === "warning" ? "alert" : "status"} presentation="inline">
      <AlertDescription>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex min-w-0 flex-1 basis-56 items-start gap-2">
            <Icon
              aria-hidden="true"
              className={`mt-0.5 size-4 shrink-0 ${tone === "warning" ? "text-warning" : "text-muted-foreground"}`}
            />
            <div className="flex min-w-0 flex-1 flex-col gap-1">
              <span className="text-foreground">{children}</span>
              {error && (
                <span role="alert" className="text-destructive">
                  {error}
                </span>
              )}
            </div>
          </div>
          {action}
        </div>
      </AlertDescription>
    </Alert>
  );
}
