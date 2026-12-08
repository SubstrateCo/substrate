import { externalProviders } from "@substrate/contracts/external-assistants";

import { useId, type ReactNode } from "react";

import { HarnessIcon } from "@/components/agents/model-picker/harness-icon";
import { ProviderMark } from "@/components/agents/provider-mark/provider-mark";
import { Field, FieldContent, FieldError, FieldLabel } from "@/components/ui/field";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { harnessOptions } from "@/lib/agents/harness/harness-meta";
import { Cloud, Laptop } from "lucide-react";

/** Where the first agent runs: a harness on this desktop, or an assistant the owner already uses. */
export type FirstAgentPath = "agent" | "assistant";

const paths: readonly FirstAgentPath[] = ["agent", "assistant"];

/** The products behind an option, decorative, on one line. */
function Marks({ children }: { children: ReactNode }) {
  return (
    <span aria-hidden="true" className="flex h-5 shrink-0 items-center gap-2">
      {children}
    </span>
  );
}

/** One mark in the same box as the others, so marks of any shape share a line and gaps. */
function MarkBox({ children }: { children: ReactNode }) {
  return <span className="grid size-4 place-items-center">{children}</span>;
}

/**
 * One option, laid out as a `RuntimeChoice` card: media, text, marks where its tag sits, radio.
 * The icon, title, marks and radio share the first line. The text is plain, not
 * `FieldDescription`, which balances its lines in a horizontal field and so wraps a long
 * description at half the width.
 */
function ChoiceCard({
  id,
  value,
  icon,
  title,
  description,
  note,
  marks,
}: {
  id: string;
  value: FirstAgentPath;
  icon: ReactNode;
  title: string;
  description: string;
  note?: string;
  marks: ReactNode;
}) {
  return (
    <FieldLabel htmlFor={`${id}-${value}`}>
      <Field orientation="horizontal">
        <span aria-hidden="true" className="grid h-5 w-8 shrink-0 place-items-center">
          {icon}
        </span>
        <FieldContent>
          <span className="font-medium">{title}</span>
          <span className="text-sm text-muted-foreground">{description}</span>
          {note && <span className="text-xs text-muted-foreground">{note}</span>}
        </FieldContent>
        {marks}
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
          icon={<Laptop className="size-4" />}
          title="On this computer"
          description="Runs with OpenCode, Claude Code or Codex."
          note={noHarness ? "No agent app is installed yet. You install one next." : undefined}
          marks={
            <Marks>
              {harnessOptions.map((option) => (
                <MarkBox key={option.value}>
                  <HarnessIcon harness={option.value} compact />
                </MarkBox>
              ))}
            </Marks>
          }
        />
        <ChoiceCard
          id={id}
          value="assistant"
          icon={<Cloud className="size-4" />}
          title="An assistant you already use"
          description="Connect Muse, Grok or ChatGPT."
          marks={
            <Marks>
              {externalProviders.map((provider) => (
                <MarkBox key={provider}>
                  <ProviderMark provider={provider} size="xs" />
                </MarkBox>
              ))}
            </Marks>
          }
        />
      </RadioGroup>
      {error && <FieldError id={`${id}-error`}>{error}</FieldError>}
    </Field>
  );
}
