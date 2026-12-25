import { startupInstructions } from "@substrate/contracts/agent-tools";
import { agentLimits } from "@substrate/contracts/agents";
import { harnessInstructionsFiles, type HarnessKind } from "@substrate/contracts/harness-runtime";

import { useId } from "react";

import { LabeledField } from "@/components/forms/labeled-field";
import { CodeBlock, CodeBlockContent } from "@/components/ui/code-block";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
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

/** What the agent should help with, and a preview of the rules Substrate adds before them. */
export function InstructionsField({
  field,
  label,
  hideLabel = false,
  harness,
  name,
  agentId,
  rules,
  compact = false,
}: {
  field: InstructionsFieldApi;
  label: string;
  hideLabel?: boolean;
  harness?: HarnessKind;
  name: string;
  agentId?: string;
  rules: boolean;
  compact?: boolean;
}) {
  const { organizationId } = useWorkspaceScope();
  const titleId = useId();
  const invalid = !field.state.meta.isValid;
  const startupText =
    rules && harness
      ? startupInstructions({
          name: name.trim() || "Your agent’s name",
          id: agentId ?? "Assigned when saved",
          organizationId,
        }).trimEnd()
      : "";

  return (
    <div
      className={cn(
        "grid gap-3",
        compact &&
          "max-md:group-has-[textarea:focus]/dialog-prompt:min-h-0 max-md:group-has-[textarea:focus]/dialog-prompt:flex-1 max-md:group-has-[textarea:focus]/dialog-prompt:grid-rows-1",
      )}
    >
      <LabeledField
        label={label}
        hideLabel={hideLabel}
        invalid={invalid}
        errors={field.state.meta.errors}
        renderControl={({ id, invalid: ariaInvalid, describedBy }) => (
          <div
            className={cn(
              "grid grid-rows-1",
              compact &&
                "max-md:group-has-[textarea:focus]/dialog-prompt:min-h-0 max-md:group-has-[textarea:focus]/dialog-prompt:flex-1",
            )}
          >
            <Textarea
              id={id}
              placeholder="For example: Review releases and summarize risks."
              maxLength={agentLimits.instructionsLength}
              value={field.state.value}
              onBlur={field.handleBlur}
              onChange={(event) => {
                field.handleChange(event.target.value);
                if (invalid) field.validate("blur");
              }}
              aria-invalid={ariaInvalid}
              aria-describedby={describedBy}
            />
          </div>
        )}
      />
      {rules && harness && (
        <Collapsible asChild>
          <div
            className={cn(
              "group/rules",
              compact && "max-md:group-has-[textarea:focus]/dialog-prompt:hidden",
            )}
          >
            <div className="grid text-muted-foreground hover:text-foreground">
              <CollapsibleTrigger asChild>
                {/* oxlint-disable-next-line deslop/no-shape-in-symbol-names -- focusShape selects the approved focus-ring geometry policy. */}
                <Pressable focusShape="control">
                  <span className="flex items-center gap-2 rounded-md py-2 text-sm select-none">
                    <ChevronRight
                      aria-hidden="true"
                      className="size-4 shrink-0 transition-transform duration-150 ease-out group-data-[state=open]/rules:rotate-90 motion-reduce:transition-none"
                    />
                    Built-in rules
                  </span>
                </Pressable>
              </CollapsibleTrigger>
            </div>
            <CollapsibleContent>
              <div className="max-h-64 overflow-y-auto rounded-lg bg-inset p-3">
                <section aria-labelledby={titleId} className="grid gap-3">
                  <div className="sr-only">
                    <Heading level={4} variant="inherit" id={titleId}>
                      Substrate instructions
                    </Heading>
                  </div>
                  <p className="text-xs text-muted-foreground">
                    Written with your additional instructions to a managed block in{" "}
                    {harnessInstructionsFiles[harness]}. Substrate refreshes that block when a
                    session opens and keeps the rest of the file.
                  </p>
                  <CodeBlock size="sm" variant="muted" wrap viewport="expanded">
                    <CodeBlockContent>{startupText}</CodeBlockContent>
                  </CodeBlock>
                </section>
              </div>
            </CollapsibleContent>
          </div>
        </Collapsible>
      )}
    </div>
  );
}
