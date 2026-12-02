import type { HarnessPlan } from "@substrate/contracts/harness-runtime";

import {
  TraceCollapsible,
  TraceCollapsibleContent,
  TraceCollapsibleTrigger,
  TraceDescription,
  TraceIcon,
  TraceLine,
  TraceTitle,
} from "@/components/ui/trace";
import { Check, Circle, ListTodo } from "lucide-react";

const statusLabels = {
  in_progress: "In progress",
  pending: "Pending",
  completed: "Done",
};

export function PlanProgress({ plan }: { plan: HarnessPlan }) {
  const completed = plan.steps.filter((step) => step.status === "completed").length;
  return (
    <li className="min-w-0">
      <TraceCollapsible>
        <TraceCollapsibleTrigger>
          <TraceLine>
            <TraceIcon>
              <ListTodo />
            </TraceIcon>
            <TraceTitle>Plan</TraceTitle>
            {plan.steps.length > 0 && (
              <TraceDescription>
                {completed} of {plan.steps.length} complete
              </TraceDescription>
            )}
          </TraceLine>
        </TraceCollapsibleTrigger>
        <TraceCollapsibleContent>
          {plan.summary && <p className="text-xs wrap-anywhere">{plan.summary}</p>}
          <ol className="space-y-2 text-xs">
            {plan.steps.map((step, index) => (
              <li key={index} className="flex items-start gap-2">
                {step.status === "completed" ? (
                  <Check aria-hidden="true" className="size-3.5 shrink-0" />
                ) : (
                  <Circle aria-hidden="true" className="size-3.5 shrink-0" />
                )}
                <span className="wrap-anywhere">{step.text}</span>
                <span className="shrink-0 text-muted-foreground">{statusLabels[step.status]}</span>
              </li>
            ))}
          </ol>
        </TraceCollapsibleContent>
      </TraceCollapsible>
    </li>
  );
}
