import type { ExternalProvider } from "@substrate/contracts/external-assistants";

import { useId } from "react";

import { ProviderMark } from "@/components/agents/provider-mark/provider-mark";
import { Tag } from "@/components/feedback/badges/tag";
import { Field, FieldContent, FieldDescription, FieldLabel } from "@/components/ui/field";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { externalProviderChoices } from "@/lib/external-assistants/status";
import { cn } from "cn";

/** One card per provider. A provider that cannot join with a key yet is shown but disabled. */
export function ProviderChoice({
  value,
  onValueChange,
}: {
  value: ExternalProvider | undefined;
  onValueChange: (provider: ExternalProvider) => void;
}) {
  const id = useId();
  return (
    <RadioGroup
      aria-label="Assistant"
      value={value ?? ""}
      onValueChange={(next) => {
        const choice = externalProviderChoices.find((candidate) => candidate.provider === next);
        if (choice?.available) onValueChange(choice.provider);
      }}
    >
      {externalProviderChoices.map((choice) => (
        <FieldLabel
          key={choice.provider}
          htmlFor={`${id}-${choice.provider}`}
          aria-disabled={!choice.available || undefined}
        >
          {/* The radio, a disabled one skipped by focus and arrow keys, sits on the title's line. */}
          <Field orientation="horizontal" data-disabled={!choice.available || undefined}>
            {/* A box as tall as the title's line, so the mark centres on the title. */}
            <span className="flex h-5 shrink-0 items-center">
              <ProviderMark provider={choice.provider} size="md" />
            </span>
            <FieldContent>
              <span className={cn("font-medium", !choice.available && "text-muted-foreground")}>
                {choice.label}
              </span>
              <FieldDescription>
                {choice.available
                  ? "Connect it with a key."
                  : "You can’t connect this assistant yet."}
              </FieldDescription>
            </FieldContent>
            {!choice.available && <Tag className="shrink-0">Coming soon</Tag>}
            <RadioGroupItem
              id={`${id}-${choice.provider}`}
              value={choice.provider}
              disabled={!choice.available}
            />
          </Field>
        </FieldLabel>
      ))}
    </RadioGroup>
  );
}
