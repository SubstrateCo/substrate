import type { ExternalProvider } from "@substrate/contracts/external-assistants";

import { useId } from "react";

import { ProviderMark } from "@/components/agents/provider-mark/provider-mark";
import { Tag } from "@/components/feedback/badges/tag";
import { Field, FieldContent, FieldDescription, FieldLabel } from "@/components/ui/field";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { externalProviderChoices } from "@/lib/external-assistants/status";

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
        <FieldLabel key={choice.provider} htmlFor={`${id}-${choice.provider}`}>
          <Field
            orientation="horizontal"
            className="items-center"
            data-disabled={!choice.available || undefined}
          >
            <ProviderMark provider={choice.provider} size="md" />
            <FieldContent>
              <span className="font-medium">{choice.label}</span>
              <FieldDescription>
                {choice.available
                  ? "Connect it with a key."
                  : "You can't connect this assistant yet."}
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
