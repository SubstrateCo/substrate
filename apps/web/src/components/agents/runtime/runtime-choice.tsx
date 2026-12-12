import type { HarnessKind } from "@substrate/contracts/harness-runtime";

import { useId } from "react";

import { HarnessIcon } from "@/components/agents/model-picker/harness-icon";
import { Tag, type TagTone } from "@/components/feedback/badges/tag";
import { Field, FieldContent, FieldDescription, FieldLabel } from "@/components/ui/field";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Spinner } from "@/components/ui/spinner";
import { harnessOptions } from "@/lib/agents/harness/harness-meta";
import type { HarnessReadiness } from "@/lib/agents/harness/harness-readiness";
import { Check } from "lucide-react";

const readinessTags: Record<
  Exclude<HarnessReadiness, "desktop-required">,
  { tone: TagTone; label: string }
> = {
  checking: { tone: "default", label: "Checking" },
  ready: { tone: "success", label: "Ready" },
  "sign-in": { tone: "warning", label: "Sign in" },
  install: { tone: "default", label: "Not installed" },
  "update-required": { tone: "warning", label: "Update needed" },
  missing: { tone: "destructive", label: "Can’t run" },
  error: { tone: "destructive", label: "Couldn’t check" },
};

function readinessIcon(readiness: HarnessReadiness) {
  if (readiness === "checking") return <Spinner aria-hidden="true" className="size-3" />;
  if (readiness === "ready") return <Check aria-hidden="true" className="size-3" />;
  return undefined;
}

function ReadinessTag({ readiness }: { readiness: HarnessReadiness }) {
  if (readiness === "desktop-required") return null;
  const { tone, label } = readinessTags[readiness];
  const icon = readinessIcon(readiness);
  return (
    <Tag tone={tone} icon={icon} className="shrink-0">
      {label}
    </Tag>
  );
}

/** One card per harness, with what it is and whether it can run on this desktop. */
export function RuntimeChoice({
  value,
  readiness,
  disabled,
  onValueChange,
}: {
  value: HarnessKind | undefined;
  readiness: Record<HarnessKind, HarnessReadiness>;
  disabled?: boolean;
  onValueChange: (harness: HarnessKind) => void;
}) {
  const id = useId();
  return (
    <RadioGroup
      aria-label="Runtime"
      value={value ?? ""}
      disabled={disabled}
      onValueChange={(next) => {
        const option = harnessOptions.find((candidate) => candidate.value === next);
        if (option) onValueChange(option.value);
      }}
    >
      {harnessOptions.map((option) => (
        <FieldLabel key={option.value} htmlFor={`${id}-${option.value}`}>
          <Field orientation="horizontal" className="items-center">
            <HarnessIcon harness={option.value} />
            <FieldContent className="min-w-0">
              <span className="flex flex-wrap items-center gap-2">
                <span className="font-medium">{option.label}</span>
                <ReadinessTag readiness={readiness[option.value]} />
              </span>
              <FieldDescription>{option.description}</FieldDescription>
            </FieldContent>
            <RadioGroupItem id={`${id}-${option.value}`} value={option.value} />
          </Field>
        </FieldLabel>
      ))}
    </RadioGroup>
  );
}
