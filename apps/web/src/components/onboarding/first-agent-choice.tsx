import { externalProviders } from "@substrate/contracts/external-assistants";

import { useId, type ReactNode } from "react";

import { HarnessIcon } from "@/components/agents/model-picker/harness-icon";
import { ProviderMark } from "@/components/agents/provider-mark/provider-mark";
import {
  Field,
  FieldContent,
  FieldDescription,
  FieldError,
  FieldLabel,
} from "@/components/ui/field";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { harnessOptions } from "@/lib/agents/harness/harness-meta";

/** Where the first agent runs: a harness on this desktop, or an assistant the owner already uses. */
export type FirstAgentPath = "agent" | "assistant";

const paths: readonly FirstAgentPath[] = ["agent", "assistant"];

function Marks({ children }: { children: ReactNode }) {
  return (
    <span aria-hidden="true" className="flex items-center gap-2">
      {children}
    </span>
  );
}

function ChoiceCard({
  id,
  value,
  title,
  description,
  note,
  marks,
}: {
  id: string;
  value: FirstAgentPath;
  title: string;
  description: string;
  note?: string;
  marks: ReactNode;
}) {
  return (
    <FieldLabel htmlFor={`${id}-${value}`}>
      <Field orientation="horizontal" className="items-center">
        <FieldContent>
          <span className="font-medium">{title}</span>
          <FieldDescription>{description}</FieldDescription>
          {marks}
          {note && <FieldDescription>{note}</FieldDescription>}
        </FieldContent>
        <RadioGroupItem id={`${id}-${value}`} value={value} />
      </Field>
    </FieldLabel>
  );
}

/**
 * The two ways to get a first agent, as equals: neither is chosen at first. `noHarness` adds a
 * plain fact under the first one, not a recommendation.
 */
export function FirstAgentChoice({
  value,
  noHarness,
  error,
  onValueChange,
}: {
  value: FirstAgentPath | undefined;
  noHarness: boolean;
  error: string | undefined;
  onValueChange: (path: FirstAgentPath) => void;
}) {
  const id = useId();
  return (
    <Field data-invalid={!!error}>
      <RadioGroup
        aria-label="Where your agent runs"
        aria-invalid={!!error || undefined}
        aria-describedby={error ? `${id}-error` : undefined}
        value={value ?? ""}
        onValueChange={(next) => {
          const path = paths.find((candidate) => candidate === next);
          if (path) onValueChange(path);
        }}
      >
        <ChoiceCard
          id={id}
          value="agent"
          title="Run an agent on this computer"
          description="Substrate runs OpenCode, Claude Code or Codex on this desktop with your account."
          note={
            noHarness
              ? "No agent app is installed on this computer yet. You can install one in the next step."
              : undefined
          }
          marks={
            <Marks>
              {harnessOptions.map((option) => (
                <HarnessIcon key={option.value} harness={option.value} compact />
              ))}
            </Marks>
          }
        />
        <ChoiceCard
          id={id}
          value="assistant"
          title="Connect an assistant you already use"
          description="Your assistant from Muse, Grok or ChatGPT works here with your access."
          marks={
            <Marks>
              {externalProviders.map((provider) => (
                <ProviderMark key={provider} provider={provider} size="xs" />
              ))}
            </Marks>
          }
        />
      </RadioGroup>
      {error && <FieldError id={`${id}-error`}>{error}</FieldError>}
    </Field>
  );
}
