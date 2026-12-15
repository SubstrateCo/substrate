import { cn } from "cn";
import { Check } from "lucide-react";

/**
 * The steps of a short flow, in order, with the current one marked. It spans its container, with
 * lines between the steps. Not a navigation control.
 */
export function StepList({ steps, current }: { steps: readonly string[]; current: number }) {
  return (
    <ol aria-label="Steps" className="flex w-full min-w-0 items-center gap-2 text-sm">
      {steps.map((label, index) => {
        const done = index < current;
        const active = index === current;
        const last = index === steps.length - 1;
        return (
          <li
            key={label}
            aria-current={active ? "step" : undefined}
            className={cn("flex min-w-0 items-center gap-2", !last && "flex-1")}
          >
            <span
              aria-hidden="true"
              className={cn(
                "grid size-5 shrink-0 place-items-center rounded-full border text-xs tabular-nums",
                done && "border-primary bg-primary text-primary-foreground",
                active && "border-primary text-primary",
                !done && !active && "text-muted-foreground",
              )}
            >
              {done ? <Check className="size-3" /> : index + 1}
            </span>
            <span
              className={cn(
                "min-w-0 break-words",
                active ? "font-medium" : "text-muted-foreground",
              )}
            >
              {label}
              {done && <span className="sr-only"> (done)</span>}
            </span>
            {!last && (
              <span
                aria-hidden="true"
                className={cn("h-px min-w-4 flex-1", done ? "bg-primary" : "bg-border")}
              />
            )}
          </li>
        );
      })}
    </ol>
  );
}
