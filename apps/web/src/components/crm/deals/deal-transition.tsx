import { dealTransitionFormSchema, toDealTransitionInput } from "@substrate/contracts/crm/forms";
import type { DealOutcome } from "@substrate/contracts/crm/input";

import { revalidateLogic, useForm } from "@tanstack/react-form";

import { useState } from "react";

import { FormDialog } from "@/components/feedback/dialogs/form-dialog";
import { FormTextField } from "@/components/forms/form-text-field";
import { SelectField } from "@/components/forms/select-field";
import { outcomeOptions } from "@/components/records/record-kinds";

export function DealTransition({
  stageId,
  outcome,
  lostReason,
  stages,
  pending,
  error,
  onClose,
  onSubmit,
}: {
  stageId: string;
  outcome: DealOutcome;
  lostReason: string | null;
  stages: { value: string; label: string }[];
  pending: boolean;
  error: Error | null;
  onClose: () => void;
  onSubmit: (
    stageId: string,
    outcome: DealOutcome,
    lostReason: string | null,
    requestId: string,
  ) => void;
}) {
  const [requestId] = useState(() => crypto.randomUUID());
  const form = useForm({
    defaultValues: { stageId, outcome, lostReason: lostReason ?? "" },
    validationLogic: revalidateLogic({ mode: "blur", modeAfterSubmission: "change" }),
    validators: { onDynamic: dealTransitionFormSchema },
    onSubmit: ({ value }) => {
      const input = toDealTransitionInput(value);
      onSubmit(input.stageId, input.outcome, input.lostReason, requestId);
    },
  });
  return (
    <FormDialog
      title="Move deal"
      description="Stage and outcome changes are recorded in this deal’s history. Reopening removes it from current closed-period results."
      saveLabel="Move deal"
      pending={pending}
      error={error}
      errorDescription="Couldn’t move this deal. It may have changed. Refresh and try again."
      onClose={onClose}
      onSubmit={() => void form.handleSubmit()}
    >
      <form.Field name="stageId">
        {(field) => (
          <SelectField
            label="Stage"
            value={field.state.value}
            onChange={(value) => field.handleChange(value)}
            onBlur={field.handleBlur}
            errors={field.state.meta.errors}
            options={stages}
          />
        )}
      </form.Field>
      <form.Field name="outcome">
        {(field) => (
          <SelectField
            label="Outcome"
            value={field.state.value}
            onChange={(value) => field.handleChange(value)}
            onBlur={field.handleBlur}
            options={outcomeOptions}
          />
        )}
      </form.Field>
      <form.Subscribe selector={(state) => state.values.outcome === "lost"}>
        {(lost) =>
          lost && (
            <form.Field name="lostReason">
              {(field) => (
                <FormTextField
                  field={field}
                  id="crm-lost-reason"
                  label="Lost reason"
                  multiline
                  aria-required
                  maxLength={2000}
                />
              )}
            </form.Field>
          )
        }
      </form.Subscribe>
    </FormDialog>
  );
}
