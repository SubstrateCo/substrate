import { Timestamp } from "@/components/time/timestamp";
import type { ConnectionStep } from "@/lib/external-assistants/connection-steps";
import { cn } from "cn";
import { Check } from "lucide-react";

/**
 * How far the assistant got in connecting, top to bottom. The markers match `StepList`; each step
 * also says what it means now and when it happened. The first open step is the current one.
 */
export function ConnectionSteps({ steps }: { steps: readonly ConnectionStep[] }) {
  const current = steps.findIndex((step) => !step.done);
  return (
    <ol aria-label="Connection steps" className="grid min-w-0 gap-4">
      {steps.map((step, index) => {
        const active = index === current;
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
                step.done && "border-primary bg-primary text-primary-foreground",
                active && "border-primary text-primary",
                !step.done && !active && "text-muted-foreground",
              )}
            >
              {step.done ? <Check className="size-3" /> : index + 1}
            </span>
            <div className="grid min-w-0 flex-1 gap-0.5 text-sm">
              <p className="flex min-w-0 flex-wrap items-baseline gap-x-2">
                <span className={cn("font-medium", !step.done && "text-muted-foreground")}>
                  {step.title}
                  <span className="sr-only">{step.done ? " (done)" : " (not yet)"}</span>
                </span>
                {step.at && <Timestamp value={step.at} className="text-xs text-muted-foreground" />}
              </p>
              <p className="text-muted-foreground">{step.detail}</p>
            </div>
          </li>
        );
      })}
    </ol>
  );
}
