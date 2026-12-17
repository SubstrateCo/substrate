import {
  defaultExecutionLimits,
  executionLimits,
  type ExecutionLimits,
} from "@substrate/contracts/agents";

import { useId } from "react";

import { GroupTitle, SettingsRow } from "@/components/layout/settings-section";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { limitsChanged } from "@/lib/agents/agent-fields";

const fields = [
  {
    key: "starts",
    label: "Turn starts",
    description: "Includes retries and scheduled follow-ups.",
  },
  { key: "tools", label: "Tool calls", description: "How many times the agent can use a tool." },
  {
    key: "minutes",
    label: "Run time (minutes)",
    description: "Total time across turns for the same task.",
  },
  {
    key: "proposals",
    label: "Approval requests",
    description: "How many actions the agent can propose initially.",
  },
  {
    key: "reviewedProposals",
    label: "Total after approvals",
    description:
      "In a direct chat, each approved action that runs unlocks one more request, up to this total.",
  },
] as const;

export function ExecutionLimitFields({
  limits,
  onChange,
  onBlur,
  disabled,
}: {
  limits: ExecutionLimits;
  onChange: (value: ExecutionLimits) => void;
  onBlur: () => void;
  disabled: boolean;
}) {
  const id = useId();
  const errors = executionLimits.safeParse(limits).error?.issues;
  function change(key: keyof ExecutionLimits, value: number | null) {
    const next = { ...limits, [key]: value };
    if (key === "proposals" && value === null) next.reviewedProposals = null;
    onChange(next);
  }
  return (
    <section aria-label="Execution limits" className="min-w-0 space-y-3 py-5 last:pb-0">
      <GroupTitle
        title="Execution limits"
        description="Limits apply to each task. A new request gets a fresh budget."
        actions={
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={disabled || !limitsChanged(limits)}
            onClick={() => onChange(defaultExecutionLimits)}
          >
            Restore defaults
          </Button>
        }
      />
      <div className="divide-y">
        {fields.map(({ key, label, description }) => {
          const value = limits[key];
          const input = `${id}-${key}`;
          const error = errors?.find((issue) => issue.path[0] === key);
          const followsInitial = key === "reviewedProposals" && limits.proposals === null;
          return (
            <SettingsRow
              key={key}
              label={label}
              description={description}
              htmlFor={input}
              control={
                <>
                  <div className="flex w-24 min-w-0">
                    <Input
                      id={input}
                      type="number"
                      min={1}
                      step={1}
                      disabled={disabled || value === null}
                      value={value === null || Number.isNaN(value) ? "" : value}
                      onChange={(event) => change(key, event.target.valueAsNumber)}
                      onBlur={onBlur}
                      aria-invalid={!!error}
                      aria-describedby={error ? `${input}-error` : undefined}
                    />
                  </div>
                  <FieldLabel>
                    <Checkbox
                      aria-label={`Unlimited ${label.toLowerCase()}`}
                      checked={value === null}
                      disabled={disabled || followsInitial}
                      onCheckedChange={(checked) =>
                        change(key, checked ? null : defaultExecutionLimits[key])
                      }
                    />
                    Unlimited
                  </FieldLabel>
                </>
              }
            >
              {error && (
                <FieldError id={`${input}-error`}>
                  {error.code === "custom"
                    ? "The total must be at least the initial approval limit."
                    : `Enter a whole number from 1 to ${key === "minutes" ? "35,791" : "2,147,483,647"}.`}
                </FieldError>
              )}
            </SettingsRow>
          );
        })}
      </div>
    </section>
  );
}
