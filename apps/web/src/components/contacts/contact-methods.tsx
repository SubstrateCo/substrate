import type { ContactIdentifierType } from "@substrate/contracts/contacts/input";

import { useState } from "react";

import type { getContact } from "@/api/contacts/requests";
import { ConfirmDialog } from "@/components/feedback/confirm-dialog";
import { ContentNotice } from "@/components/feedback/content-notice";
import { FormDialog } from "@/components/feedback/form-dialog";
import { formText } from "@/components/forms/form-text";
import { NativeField } from "@/components/forms/native-form";
import { SelectField } from "@/components/forms/select-field";
import { RecordSection, RecordSectionAction, recordRows } from "@/components/layout/record-section";
import { RowAction, RowActions } from "@/components/layout/row-actions";
import { Item, ItemActions, ItemContent, ItemDescription } from "@/components/ui/item";
import { TextLink } from "@/components/ui/text-link";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { useMediaQuery } from "@/hooks/use-media-query";
import { useRecordMutation } from "@/queries/records/mutations";
import { Pencil, Plus, Trash2 } from "lucide-react";

type Identifier = Awaited<ReturnType<typeof getContact>>["identifiers"][number];

function contactMethodHref(identifier: Identifier) {
  if (identifier.type === "email") return `mailto:${identifier.value}`;
  return `tel:${identifier.value}${identifier.extension ? `;ext=${identifier.extension}` : ""}`;
}

export function ContactMethods({
  contactEntityId,
  identifiers,
  canEdit,
}: {
  contactEntityId: string;
  identifiers: Identifier[];
  canEdit: boolean;
}) {
  const mobile = useMediaQuery("(max-width: 767px)");
  const { organizationId } = useWorkspaceScope();
  const [dialog, setDialog] = useState<
    { kind: "edit"; record?: Identifier } | { kind: "remove"; record: Identifier } | null
  >(null);
  const mutation = useRecordMutation(organizationId, "contacts");
  return (
    <RecordSection
      aria-label="Contact methods"
      title="Contact methods"
      actions={
        canEdit && (
          <RecordSectionAction
            label="Add contact method"
            onClick={() => setDialog({ kind: "edit" })}
          >
            <Plus aria-hidden="true" />
          </RecordSectionAction>
        )
      }
    >
      {!identifiers.length && (
        <ContentNotice variant="inline" title="No email addresses or phone numbers added" />
      )}
      <ul className={recordRows}>
        {identifiers.map((identifier) => (
          <Item key={identifier.id} asChild size="xs" className="group/row">
            <li>
              <ItemContent className="min-w-0">
                {mobile ? (
                  <TextLink className="wrap-anywhere" href={contactMethodHref(identifier)}>
                    {identifier.value}
                    {identifier.extension ? ` ext. ${identifier.extension}` : ""}
                  </TextLink>
                ) : (
                  <p className="wrap-anywhere">
                    {identifier.value}
                    {identifier.extension ? ` ext. ${identifier.extension}` : ""}
                  </p>
                )}
                <ItemDescription>
                  {identifier.label || (identifier.type === "email" ? "Email" : "Phone")}
                  {identifier.isPrimary ? " · Primary" : ""}
                </ItemDescription>
              </ItemContent>
              {canEdit && (
                <ItemActions>
                  <RowActions label="Contact method actions">
                    <RowAction
                      label="Edit contact method"
                      onClick={() => setDialog({ kind: "edit", record: identifier })}
                    >
                      <Pencil aria-hidden />
                    </RowAction>
                    <RowAction
                      label="Remove contact method"
                      destructive
                      onClick={() => {
                        mutation.reset();
                        setDialog({ kind: "remove", record: identifier });
                      }}
                    >
                      <Trash2 aria-hidden />
                    </RowAction>
                  </RowActions>
                </ItemActions>
              )}
            </li>
          </Item>
        ))}
      </ul>
      {dialog?.kind === "edit" && (
        <ContactMethodEditor
          contactEntityId={contactEntityId}
          record={dialog.record}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog?.kind === "remove" && (
        <ConfirmDialog
          title="Remove contact method?"
          description="Remove this email address or phone number from the contact. This does not merge contacts or change any user’s identity."
          confirmLabel="Remove contact method"
          destructive
          pending={mutation.isPending}
          error={mutation.error}
          errorDescription="Couldn’t remove this contact method. Try again."
          onClose={() => setDialog(null)}
          onConfirm={() =>
            mutation.mutate(
              { action: "removeIdentifier", organizationId, contactEntityId, id: dialog.record.id },
              { onSuccess: () => setDialog(null) },
            )
          }
        />
      )}
    </RecordSection>
  );
}

function ContactMethodEditor({
  contactEntityId,
  record,
  onClose,
}: {
  contactEntityId: string;
  record?: Identifier;
  onClose: () => void;
}) {
  const { organizationId } = useWorkspaceScope();
  const mutation = useRecordMutation(organizationId, "contacts");
  const [type, setType] = useState<ContactIdentifierType>(record?.type ?? "email");
  return (
    <FormDialog
      title={record ? "Edit contact method" : "New contact method"}
      description="Contact details do not create a user, invite anyone, or merge matching contacts."
      saveLabel={record ? "Save" : "Create contact method"}
      nativeValidation
      pending={mutation.isPending}
      error={mutation.error}
      errorDescription="Couldn’t save this contact method. Check the email address or international phone number."
      onClose={onClose}
      onSubmit={(form) => {
        const fields = {
          organizationId,
          contactEntityId,
          type,
          value: formText(form, "value"),
          label: formText(form, "label") || null,
          extension: record?.extension ?? null,
          isPrimary: record?.isPrimary ?? false,
        };
        mutation.mutate(
          record
            ? { action: "updateIdentifier", id: record.id, ...fields }
            : { action: "addIdentifier", ...fields },
          { onSuccess: onClose },
        );
      }}
    >
      <SelectField
        label="Type"
        value={type}
        onChange={setType}
        options={[
          { value: "email", label: "Email" },
          { value: "phone", label: "Phone" },
        ]}
      />
      <NativeField
        id="contact-method-value"
        name="value"
        label={type === "email" ? "Email address" : "Phone number"}
        type={type === "email" ? "email" : "tel"}
        defaultValue={record?.value ?? ""}
        description={
          type === "phone"
            ? "Use the international format with + and the country calling code."
            : undefined
        }
        required
        missingMessage={type === "email" ? "Enter an email address." : "Enter a phone number."}
        maxLength={1000}
      />
      <NativeField
        id="contact-method-label"
        name="label"
        label="Label"
        defaultValue={record?.label ?? ""}
        placeholder="For example: Work"
        maxLength={1000}
      />
    </FormDialog>
  );
}
