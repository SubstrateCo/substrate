import {
  interactionFormSchema,
  type InteractionFormValues,
} from "@substrate/contracts/context/interaction-forms";
import type { InteractionKind } from "@substrate/contracts/context/interactions";

import { revalidateLogic, useForm } from "@tanstack/react-form";

import { interactionTypes } from "../interaction-types";
import { z } from "zod";

const emptyValues: InteractionFormValues = {
  participants: [],
  kind: "call",
  occurredAt: "",
  endedAt: "",
  summary: "",
  messageId: "",
  consent: false,
};

/** One form for the interaction dialogs. Its rules follow the fields the dialog shows. */
export function useInteractionForm({
  defaultValues,
  rules,
  ended = true,
  summary = true,
  onSubmit,
}: {
  defaultValues: Partial<InteractionFormValues>;
  rules?: Parameters<typeof interactionFormSchema>[0];
  ended?: boolean;
  summary?: boolean;
  onSubmit: (values: InteractionFormValues) => void;
}) {
  const schema = interactionFormSchema(rules);
  return useForm({
    defaultValues: { ...emptyValues, ...defaultValues },
    validationLogic: revalidateLogic({ mode: "submit", modeAfterSubmission: "change" }),
    validators: {
      onDynamic: schema.safeExtend({
        endedAt: ended ? schema.shape.endedAt : z.string().overwrite(() => ""),
        summary: summary ? schema.shape.summary : z.string(),
      }),
    },
    onSubmit: ({ value }) => onSubmit(value),
  });
}

export type InteractionForm = ReturnType<typeof useInteractionForm>;

export function interactionKindOptions(kinds: readonly InteractionKind[]) {
  return kinds.map((value) => ({ value, label: interactionTypes[value].label }));
}
