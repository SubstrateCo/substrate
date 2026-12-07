import {
  interactionFormSchema,
  localDateTime,
  toInteractionInput,
} from "@substrate/contracts/context/interaction-forms";

import { useState } from "react";
import { View } from "react-native";

import { ParticipantsField, type ParticipantChoice } from "./participants-field";
import { DateTimeField } from "@/components/ui/date-time-field";
import { Text } from "@/components/ui/text";
import { interactionKindLabels, type InteractionKind } from "@/features/records/format";
import { SelectField, TextField } from "@/features/records/ui/fields";
import { FormSheet } from "@/features/records/ui/sheet";
import type { QueryScope } from "@/queries/keys";

export type InteractionDraft = {
  participants: string[];
  kind: InteractionKind;
  occurredAt: string;
  endedAt: string | null;
  summary: string;
};

// The web dialogs list call first, then meeting, email, message, note and other.
const kindOrder: InteractionKind[] = ["call", "meeting", "email", "message", "note", "other"];
const kinds = kindOrder.map((value) => ({ value, label: interactionKindLabels[value] }));

const fieldNames = ["participants", "kind", "occurredAt", "endedAt", "summary"] as const;

type Values = {
  participants: ParticipantChoice[];
  kind: InteractionKind;
  occurredAt: Date | null;
  endedAt: Date | null;
  summary: string;
};

/** The schema's first message for a field, shown under it once the person tried to save. */
function fieldErrors(
  values: Values,
  rules: { participants: boolean; times: boolean },
): Partial<Record<keyof Values, string>> {
  const result = interactionFormSchema(rules).safeParse({
    participants: values.participants.map((participant) => ({
      contactEntityId: participant.entityId,
      name: participant.name,
    })),
    kind: values.kind,
    occurredAt: localDateTime(values.occurredAt),
    endedAt: localDateTime(values.endedAt),
    summary: values.summary,
    messageId: "",
    consent: false,
  });
  if (result.success) return {};
  const errors: Partial<Record<keyof Values, string>> = {};
  for (const issue of result.error.issues) {
    const key = fieldNames.find((name) => name === issue.path[0]);
    if (key && !errors[key]) errors[key] = issue.message;
  }
  return errors;
}

function toDraft(values: Values): InteractionDraft {
  return toInteractionInput({
    participants: values.participants.map((participant) => ({
      contactEntityId: participant.entityId,
      name: participant.name,
    })),
    kind: values.kind,
    occurredAt: localDateTime(values.occurredAt),
    endedAt: localDateTime(values.endedAt),
    summary: values.summary,
    messageId: "",
    consent: false,
  });
}

function InteractionFields({
  scope,
  values,
  errors,
  participants,
  times,
  onChange,
}: {
  scope: QueryScope;
  values: Values;
  errors: Partial<Record<keyof Values, string>>;
  participants: boolean;
  times: boolean;
  onChange: (patch: Partial<Values>) => void;
}) {
  return (
    <>
      {participants ? (
        <View className="gap-1">
          <ParticipantsField
            scope={scope}
            value={values.participants}
            onChange={(next) => onChange({ participants: next })}
          />
          {errors.participants ? (
            <Text className="text-xs text-destructive">{errors.participants}</Text>
          ) : null}
        </View>
      ) : null}
      {times ? (
        <>
          <SelectField
            label="Kind"
            value={values.kind}
            onChange={(kind) => onChange({ kind })}
            choices={kinds}
          />
          <View className="gap-1.5">
            <Text className="text-sm font-medium">Occurred at</Text>
            <DateTimeField
              mode="datetime"
              label="Occurred at"
              value={values.occurredAt}
              onChange={(occurredAt) => onChange({ occurredAt })}
              invalid={!!errors.occurredAt}
            />
            {errors.occurredAt ? (
              <Text className="text-xs text-destructive">{errors.occurredAt}</Text>
            ) : null}
          </View>
          <View className="gap-1.5">
            <Text className="text-sm font-medium">Ended at (optional)</Text>
            <DateTimeField
              mode="datetime"
              label="Ended at"
              clearable
              value={values.endedAt}
              minimumDate={values.occurredAt ?? undefined}
              onChange={(endedAt) => onChange({ endedAt })}
              invalid={!!errors.endedAt}
            />
            {errors.endedAt ? (
              <Text className="text-xs text-destructive">{errors.endedAt}</Text>
            ) : null}
          </View>
        </>
      ) : null}
      <TextField
        label="Summary"
        value={values.summary}
        onChange={(summary) => onChange({ summary })}
        multiline
        maxLength={10000}
        error={errors.summary ?? null}
      />
    </>
  );
}

/** "New interaction", as the web dialog: contacts, kind, start and optional end, and a summary. */
export function InteractionForm({
  scope,
  contact,
  pending,
  error,
  onSubmit,
  onClose,
}: {
  scope: QueryScope;
  /** The contact the interaction starts with, such as the one whose page is open. */
  contact?: ParticipantChoice;
  pending: boolean;
  error: Error | null;
  onSubmit: (draft: InteractionDraft) => void;
  onClose: () => void;
}) {
  const [values, setValues] = useState<Values>(() => ({
    participants: contact ? [contact] : [],
    kind: "call",
    occurredAt: new Date(),
    endedAt: null,
    summary: "",
  }));
  const [tried, setTried] = useState(false);
  const rules = { participants: true, times: true };
  const errors = fieldErrors(values, rules);
  const valid = Object.keys(errors).length === 0;
  return (
    <FormSheet
      title="New interaction"
      description="Everyone in the workspace can read the interaction."
      saveLabel="Create interaction"
      dirty={values.summary.length > 0 || values.participants.length > (contact ? 1 : 0)}
      pending={pending}
      canSave
      error={error}
      onClose={onClose}
      onSave={() => {
        setTried(true);
        if (valid) onSubmit(toDraft(values));
      }}
    >
      <InteractionFields
        scope={scope}
        values={values}
        errors={tried ? errors : {}}
        participants
        times
        onChange={(patch) => setValues((current) => ({ ...current, ...patch }))}
      />
    </FormSheet>
  );
}

/**
 * "Edit interaction", as the web dialog: an interaction logged by hand changes its contacts, kind
 * and times too; one recorded from a message or meeting changes only its summary.
 */
export function InteractionEditForm({
  scope,
  interaction,
  pending,
  error,
  onSubmit,
  onClose,
}: {
  scope: QueryScope;
  interaction: {
    origin: string;
    kind: InteractionKind;
    occurredAt: string;
    endedAt: string | null;
    summary: string;
    participants: readonly { contactEntityId: string; name: string }[];
  };
  pending: boolean;
  error: Error | null;
  onSubmit: (change: Partial<InteractionDraft> & { summary: string }) => void;
  onClose: () => void;
}) {
  const manual = interaction.origin === "manual";
  const initial: Values = {
    participants: interaction.participants.map((participant) => ({
      entityId: participant.contactEntityId,
      name: participant.name,
    })),
    kind: interaction.kind,
    occurredAt: new Date(interaction.occurredAt),
    endedAt: interaction.endedAt ? new Date(interaction.endedAt) : null,
    summary: interaction.summary,
  };
  const [values, setValues] = useState(initial);
  const [tried, setTried] = useState(false);
  const rules = { participants: manual, times: manual };
  const errors = fieldErrors(values, rules);
  const valid = Object.keys(errors).length === 0;
  return (
    <FormSheet
      title="Edit interaction"
      description="The summary remains visible to everyone in the workspace."
      saveLabel="Save"
      dirty={JSON.stringify(values) !== JSON.stringify(initial)}
      pending={pending}
      canSave
      error={error}
      onClose={onClose}
      onSave={() => {
        setTried(true);
        if (!valid) return;
        const draft = toDraft(values);
        onSubmit(manual ? draft : { summary: draft.summary });
      }}
    >
      <InteractionFields
        scope={scope}
        values={values}
        errors={tried ? errors : {}}
        participants={manual}
        times={manual}
        onChange={(patch) => setValues((current) => ({ ...current, ...patch }))}
      />
    </FormSheet>
  );
}
