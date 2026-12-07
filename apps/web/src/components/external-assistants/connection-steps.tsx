import { Timestamp } from "@/components/time/timestamp";
import type {
  ConnectionStep,
  ConnectionStepState,
} from "@/lib/external-assistants/connection-steps";
import { cn } from "cn";
import { Check } from "lucide-react";

const spoken: Record<ConnectionStepState, string> = {
  done: " (done)",
  pending: " (not yet)",
  before: " (done before)",
};

/**
 * How far the assistant got in connecting, top to bottom. The markers match `StepList`; each step
 * also says what it means now and when it happened. The first pending step is the current one. A
 * step done before, below a pending one, stays quiet: its number, its date and a note.
 */
export function ConnectionSteps({ steps }: { steps: readonly ConnectionStep[] }) {
  const current = steps.findIndex((step) => step.state === "pending");
  return (
    <ol aria-label="Connection steps" className="grid min-w-0 gap-4">
      {steps.map((step, index) => {
        const active = index === current;
        const done = step.state === "done";
        return (
          <li
            key={step.key}
            aria-current={active ? "step" : undefined}
            className="flex min-w-0 items-start gap-3"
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
            <div className="grid min-w-0 flex-1 gap-0.5 text-sm">
              {/* The time keeps its line beside the title and never wraps under it. */}
              <p className="flex min-w-0 items-baseline gap-2">
                <span
                  className={cn("min-w-0 truncate font-medium", !done && "text-muted-foreground")}
                >
                  {step.title}
                  <span className="sr-only">{spoken[step.state]}</span>
                </span>
                {step.at && (
                  <Timestamp
                    value={step.at}
                    className="shrink-0 text-xs whitespace-nowrap text-muted-foreground"
                  />
                )}
              </p>
              <p className="text-muted-foreground">{step.detail}</p>
            </div>
          </li>
        );
      })}
    </ol>
  );
}
