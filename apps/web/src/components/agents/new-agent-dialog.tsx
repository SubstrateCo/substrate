import type { HarnessKind } from "@substrate/contracts/harness-runtime";

import { revalidateLogic, useForm } from "@tanstack/react-form";
import { useQuery } from "@tanstack/react-query";

import { useId, useState } from "react";

import { StepList } from "./create/step-list";
import { InstructionsField } from "./editors/instructions-field";
import { HarnessIcon } from "./model-picker/harness-icon";
import { defaultModelLabel, ModelList } from "./model-picker/model-list";
import { HarnessSetup } from "./runtime/harness-setup";
import { RuntimeChoice } from "./runtime/runtime-choice";
import { useHarnessReadiness } from "./runtime/use-harness-readiness";
import { PendingButton } from "@/components/feedback/actions/pending-button";
import { FormMessage } from "@/components/feedback/dialogs/form-message";
import { keepFocusOnPointerDown } from "@/components/feedback/dialogs/keep-focus";
import { modalDialogProps } from "@/components/feedback/dialogs/modal-dialog";
import { useFocusReturn } from "@/components/feedback/dialogs/use-focus-return";
import { FormTextField } from "@/components/forms/form-text-field";
import { SettingsNote } from "@/components/layout/settings-section";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { FieldDescription, FieldSet } from "@/components/ui/field";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { agentFields } from "@/lib/agents/agent-fields";
import { harnessLabel } from "@/lib/agents/harness/harness-meta";
import { canUseHarness, defaultHarness } from "@/lib/agents/harness/harness-readiness";
import { withSavedModel } from "@/lib/agents/harness/model-choices";
import { harnessBridge } from "@/lib/desktop/bridges";
import { harnessModelsQueryOptions } from "@/queries/agents/harness/models";
import { useAgentMutations } from "@/queries/agents/mutations";
import { ArrowLeft, Laptop } from "lucide-react";
import { toast } from "sonner";

const steps = [
  {
    label: "Runtime",
    next: "Next: Model",
    description: "Choose the agent that does the work. It runs on your desktop with your account.",
  },
  {
    label: "Model",
    next: "Next: Details",
    description: "Choose the model it thinks with. You can change it later.",
  },
  {
    label: "Details",
    next: "Create agent",
    description: "Name it and say what it should help with. You can change everything later.",
  },
] as const;

const detailFields = agentFields.pick({ name: true, instructions: true });

/** Creates an agent in three steps: the harness, then one of its models, then the details. */
export function NewAgentDialog({
  onClose,
  onCreated,
}: {
  onClose: () => void;
  onCreated: (id: string) => void;
}) {
  const { userId, organizationId } = useWorkspaceScope();
  const { save } = useAgentMutations(userId);
  const createFocus = useFocusReturn();
  const formId = useId();
  const desktop = !!harnessBridge();
  const { readiness } = useHarnessReadiness();
  const [step, setStep] = useState(0);
  const [picked, setPicked] = useState<HarnessKind>();
  const [model, setModel] = useState<string>();
  const harness = picked ?? defaultHarness(readiness);
  const pending = save.isPending;
  const form = useForm({
    defaultValues: { name: "", instructions: "" },
    validationLogic: revalidateLogic({ mode: "submit", modeAfterSubmission: "change" }),
    validators: { onDynamic: detailFields },
    onSubmit: ({ value }) => {
      if (pending || !harness) return;
      save.mutate(
        agentFields.parse({
          ...value,
          harness,
          model,
          enabled: true,
          maxConcurrentTurns: 3,
          disabledApps: [],
          substrateGuide: true,
        }),
        {
          onSuccess: (saved) => {
            toast.success("Agent created.");
            onCreated(saved.id);
          },
        },
      );
    },
  });
  const modal = modalDialogProps({ pending, onClose, onRestoreFocus: createFocus.restore });
  const ready = !!harness && canUseHarness(readiness[harness]);
  const current = steps[step]!;
  const label = harness ? harnessLabel(harness) : "";
  const catalog = useQuery({
    ...harnessModelsQueryOptions(userId, organizationId, harness ?? "opencode"),
    enabled: desktop && !!harness,
  });
  const modelName =
    withSavedModel(catalog.data?.models ?? [], model).saved?.name ?? defaultModelLabel;
  function chooseHarness(next: HarnessKind) {
    // A model belongs to its harness.
    if (next !== harness) setModel(undefined);
    setPicked(next);
  }
  function advance() {
    if (step === 0 && !ready) return;
    if (step < steps.length - 1) return setStep(step + 1);
    void form.handleSubmit();
  }
  return (
    <Dialog {...modal.root}>
      <DialogContent size="lg" {...modal.content}>
        <DialogHeader>
          <DialogTitle>New agent</DialogTitle>
          <DialogDescription>{current.description}</DialogDescription>
          <div className="mt-3">
            <StepList steps={steps.map((item) => item.label)} current={step} />
          </div>
        </DialogHeader>
        <form
          id={formId}
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            if (!pending) advance();
          }}
        >
          <DialogBody>
            <FieldSet disabled={pending} className="min-w-0">
              {step === 0 && (
                <>
                  <RuntimeChoice
                    value={harness}
                    readiness={readiness}
                    onValueChange={chooseHarness}
                  />
                  {harness &&
                    (desktop ? (
                      <HarnessSetup key={harness} harness={harness} />
                    ) : (
                      <SettingsNote icon={<Laptop />}>
                        Open Substrate on the desktop where this agent will run to install {label}{" "}
                        and connect your account.
                      </SettingsNote>
                    ))}
                </>
              )}
              {step === 1 && harness && (
                <div className="grid min-w-0 gap-2">
                  <ModelList
                    inline
                    label={`${label} models`}
                    harness={harness}
                    model={model}
                    onSelect={setModel}
                  />
                  <FieldDescription>
                    Leave the default if you’re not sure. Its memory model and other options are in
                    its settings.
                  </FieldDescription>
                </div>
              )}
              {step === 2 && harness && (
                <>
                  <p className="flex min-w-0 items-center gap-2 text-sm text-muted-foreground">
                    <HarnessIcon harness={harness} compact />
                    <span className="truncate">
                      {label} · {modelName}
                    </span>
                  </p>
                  <form.Field name="name">
                    {(field) => (
                      <FormTextField
                        field={field}
                        id={`${formId}-name`}
                        label="Agent name"
                        required
                        autoFocus
                        maxLength={200}
                        placeholder="For example: Release helper"
                      />
                    )}
                  </form.Field>
                  <form.Subscribe selector={(state) => state.values.name}>
                    {(name) => (
                      <form.Field name="instructions">
                        {(field) => (
                          <InstructionsField
                            field={field}
                            label="What should it help with? (optional)"
                            harness={harness}
                            name={name}
                            rules
                            compact
                          />
                        )}
                      </form.Field>
                    )}
                  </form.Subscribe>
                </>
              )}
            </FieldSet>
            <FormMessage
              error={save.error}
              errorDescription="We couldn’t create this agent. Try again."
            />
          </DialogBody>
          <DialogFooter className="sm:justify-between">
            <div>
              {step > 0 && (
                <Button
                  type="button"
                  variant="ghost"
                  disabled={pending}
                  onPointerDown={keepFocusOnPointerDown}
                  onClick={() => setStep(step - 1)}
                >
                  <ArrowLeft />
                  Back
                </Button>
              )}
            </div>
            <div className="flex flex-col-reverse gap-2 sm:flex-row">
              <Button type="button" variant="outline" disabled={pending} onClick={onClose}>
                Cancel
              </Button>
              <PendingButton type="submit" pending={pending} disabled={step === 0 && !ready}>
                {current.next}
              </PendingButton>
            </div>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
