import { startupInstructions } from "@substrate/contracts/agent-tools";
import { agentLimits } from "@substrate/contracts/agents";
import { harnessInstructionsFiles, type HarnessKind } from "@substrate/contracts/harness-runtime";

import { useId } from "react";

import { CodeBlock, CodeBlockContent } from "@/components/ui/code-block";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Field, FieldError, FieldLabel } from "@/components/ui/field";
import { Heading } from "@/components/ui/heading";
import { Pressable } from "@/components/ui/pressable";
import { Textarea } from "@/components/ui/textarea";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { cn } from "cn";
import { ChevronRight } from "lucide-react";

export type InstructionsFieldApi = {
  state: {
    value: string;
    meta: { isValid: boolean; errors: Array<{ message?: string } | undefined> };
  };
  handleBlur: () => void;
  handleChange: (value: string) => void;
  validate: (cause: "blur") => void;
};

function StartupInstructions({
  harness,
  name,
  agentId,
}: {
  harness: HarnessKind;
  name: string;
  agentId?: string;
}) {
  const { organizationId } = useWorkspaceScope();
  const text = startupInstructions({
    harness,
    name: name.trim() || "Your agent’s name",
    id: agentId ?? "Assigned when saved",
    organizationId,
  }).trimEnd();
  const titleId = useId();
  return (
    <section aria-labelledby={titleId} className="grid gap-3">
      <div className="space-y-1">
        <Heading level={4} variant="inherit" id={titleId} className="sr-only">
          Substrate instructions
        </Heading>
        <p className="text-xs text-muted-foreground">
          Written with your additional instructions to a managed block in{" "}
          {harnessInstructionsFiles[harness]}. Substrate refreshes that block when a session opens
          and keeps the rest of the file.
        </p>
      </div>
      <CodeBlock size="sm" variant="muted">
        <CodeBlockContent wrap className="max-h-64">
          {text}
        </CodeBlockContent>
      </CodeBlock>
    </section>
  );
}

/**
 * What an agent of either kind should help with. For a harness agent, a preview of the rules
 * Substrate adds before them: an external agent's provider runs it, so it has none.
 */
export function InstructionsField({
  field,
  label,
  harness,
  name,
  agentId,
  rules,
  compact = false,
  hideLabel = false,
}: {
  field: InstructionsFieldApi;
  label: string;
  /** The label names the field for screen readers only, as beside a `SettingsDetail` title. */
  hideLabel?: boolean;
  /** The harness agent's harness. Left out for an external agent, which shows no rules. */
  harness?: HarnessKind;
  name: string;
  agentId?: string;
  /** Shows a harness agent's built-in rules, which apply while the Substrate guide is on. */
  rules: boolean;
  compact?: boolean;
}) {
  const id = useId();
  const invalid = !field.state.meta.isValid;
  return (
    <div
      className={cn(
        "grid gap-3",
        compact &&
          "max-md:group-has-[textarea:focus]/agent-creator:flex max-md:group-has-[textarea:focus]/agent-creator:min-h-0 max-md:group-has-[textarea:focus]/agent-creator:flex-1 max-md:group-has-[textarea:focus]/agent-creator:flex-col",
      )}
    >
      <Field
        data-invalid={invalid}
        className={
          compact
            ? "max-md:group-has-[textarea:focus]/agent-creator:min-h-0 max-md:group-has-[textarea:focus]/agent-creator:flex-1"
            : undefined
        }
      >
        <FieldLabel htmlFor={id} className={hideLabel ? "sr-only" : undefined}>
          {label}
        </FieldLabel>
        <Textarea
          id={id}
          placeholder="For example: Review releases and summarize risks."
          className={cn(
            "max-h-128",
            compact
              ? "min-h-24 max-md:max-h-40 max-md:group-has-[textarea:focus]/agent-creator:field-sizing-fixed max-md:group-has-[textarea:focus]/agent-creator:max-h-none max-md:group-has-[textarea:focus]/agent-creator:min-h-0 max-md:group-has-[textarea:focus]/agent-creator:flex-1 max-md:group-has-[textarea:focus]/agent-creator:resize-none"
              : "min-h-32",
          )}
          maxLength={agentLimits.instructionsLength}
          value={field.state.value}
          onBlur={field.handleBlur}
          onChange={(event) => {
            field.handleChange(event.target.value);
            if (!field.state.meta.isValid) field.validate("blur");
          }}
          aria-invalid={invalid}
          aria-describedby={invalid ? `${id}-error` : undefined}
        />
        {invalid && <FieldError id={`${id}-error`} errors={field.state.meta.errors} />}
      </Field>
      {rules && harness && (
        <Collapsible asChild>
          <div
            className={cn(
              "group/rules",
              compact && "max-md:group-has-[textarea:focus]/agent-creator:hidden",
            )}
          >
            <CollapsibleTrigger asChild>
              <Pressable className="flex w-full items-center gap-2 rounded-md py-2 text-sm text-muted-foreground select-none hover:text-foreground">
                <ChevronRight
                  aria-hidden="true"
                  className="size-4 shrink-0 transition-transform duration-150 ease-out group-data-[state=open]/rules:rotate-90 motion-reduce:transition-none"
                />
                Built-in rules
              </Pressable>
            </CollapsibleTrigger>
            <CollapsibleContent>
              <div className="max-h-64 overflow-y-auto rounded-lg bg-inset p-3">
                <StartupInstructions harness={harness} name={name} agentId={agentId} />
              </div>
            </CollapsibleContent>
          </div>
        </Collapsible>
      )}
    </div>
  );
}
