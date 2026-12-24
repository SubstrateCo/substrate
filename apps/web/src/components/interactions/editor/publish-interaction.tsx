import { toInteractionInput } from "@substrate/contracts/context/interaction-forms";

import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";

import { useState } from "react";

import { InteractionFormFields, type ParticipantChoice } from "./interaction-dialogs";
import { interactionKindOptions, useInteractionForm } from "./use-interaction-form";
import { FormDialog } from "@/components/feedback/dialogs/form-dialog";
import { SelectField } from "@/components/forms/select-field";
import { RecordSectionAction } from "@/components/layout/record-section";
import { RecordResourceBoundary } from "@/components/records/record-resource-state";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Field, FieldContent, FieldLabel } from "@/components/ui/field";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { formatDateTime } from "@/lib/format/date";
import { messageLink } from "@/lib/navigation/record-links";
import { resourceState } from "@/lib/resource-state";
import { useInteractionMutation } from "@/queries/context/interactions";
import { relatedContextOptions } from "@/queries/context/links";
import { Plus } from "lucide-react";

const publicationKinds = interactionKindOptions([
  "message",
  "email",
  "meeting",
  "call",
  "note",
  "other",
]);

export function PublishInteraction({
  contact,
  available,
}: {
  contact: ParticipantChoice;
  available: boolean;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      {available && (
        <RecordSectionAction label="Record from discussion" onClick={() => setOpen(true)}>
          <Plus aria-hidden="true" />
        </RecordSectionAction>
      )}
      {open && (
        <PublicationEditor contact={contact} available={available} onClose={() => setOpen(false)} />
      )}
    </>
  );
}

function PublicationEditor({
  contact,
  available,
  onClose,
}: {
  contact: ParticipantChoice;
  available: boolean;
  onClose: () => void;
}) {
  const { organizationId } = useWorkspaceScope();
  const related = useQuery(relatedContextOptions(organizationId, contact.contactEntityId));
  const mutation = useInteractionMutation(organizationId);
  const relatedState = resourceState(related);
  const seen = new Set<string>();
  const sources = (relatedState.data ?? []).filter((row) => {
    if (row.deletedAt || seen.has(row.messageId)) return false;
    seen.add(row.messageId);
    return true;
  });
  const sourceOf = (messageId: string) => sources.find((row) => row.messageId === messageId);
  const form = useInteractionForm({
    defaultValues: { participants: [contact], kind: "message" },
    rules: { publication: true },
    onSubmit: (values) => {
      const source = sourceOf(values.messageId);
      if (!available || mutation.isPending) return;
      if (!source || related.error) return;
      const { participants, kind, occurredAt, summary } = toInteractionInput(values);
      mutation.mutate(
        {
          action: "publishInteraction",
          organizationId,
          participants,
          messageId: source.messageId,
          kind,
          occurredAt,
          summary,
          consentToContactAudience: true,
        },
        { onSuccess: onClose },
      );
    },
  });
  return (
    <form.Subscribe
      selector={(s) =>
        [s.values.messageId, s.values.consent, s.values.participants.length] as const
      }
    >
      {([messageId, consent, participantCount]) => {
        const source = sourceOf(messageId);
        return (
          <FormDialog
            title="Record interaction from discussion"
            description="Choose a linked message you can read. Confirm who this interaction was with; a message author is not automatically a customer identity."
            size="lg"
            saveLabel="Create interaction"
            disabled={
              !available || !source || !consent || participantCount === 0 || Boolean(related.error)
            }
            pending={mutation.isPending}
            error={mutation.error}
            errorDescription="Couldn’t publish this interaction. Check your source access, then try again."
            onClose={onClose}
            onSubmit={() => form.handleSubmit()}
          >
            <RecordResourceBoundary
              compact
              state={relatedState}
              onRetry={() => void related.refetch()}
            >
              {() =>
                available && (
                  <>
                    <form.Field name="messageId">
                      {(field) => (
                        <SelectField
                          label="Source message"
                          value={field.state.value}
                          onChange={field.handleChange}
                          onBlur={field.handleBlur}
                          errors={field.state.meta.errors}
                          options={[
                            { value: "", label: "None" },
                            ...sources.map((row) => ({
                              value: row.messageId,
                              label: `${row.authorName} · ${row.conversationName ?? "Discussion"} · ${formatDateTime(row.createdAt)}`,
                            })),
                          ]}
                        />
                      )}
                    </form.Field>
                    {source && (
                      <Button variant="link" size="sm" asChild>
                        <Link
                          {...messageLink(organizationId, source.conversationId, source.messageId)}
                        >
                          Review source message
                        </Link>
                      </Button>
                    )}
                  </>
                )
              }
            </RecordResourceBoundary>
            <InteractionFormFields
              form={form}
              participants
              times
              ended={false}
              kinds={publicationKinds}
              summaryLabel="Approved summary"
              summaryDescription="Write only the customer facts you approve for everyone in the workspace. Source content is not copied automatically."
            />
            <form.Field name="consent">
              {(field) => (
                <Field orientation="horizontal">
                  <Checkbox
                    id="publication-consent"
                    checked={field.state.value}
                    onCheckedChange={(checked) => field.handleChange(checked === true)}
                  />
                  <FieldContent>
                    <FieldLabel htmlFor="publication-consent">
                      I approve this summary becoming visible to everyone in the workspace. It can
                      remain visible after the source message is restricted or deleted.
                    </FieldLabel>
                  </FieldContent>
                </Field>
              )}
            </form.Field>
          </FormDialog>
        );
      }}
    </form.Subscribe>
  );
}
