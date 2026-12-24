import { contactRecordCapabilities } from "@substrate/contracts/access/capabilities";
import {
  contactIdentifierFormSchema,
  toContactIdentifierFields,
  type ContactIdentifierFormValues,
} from "@substrate/contracts/contacts/forms";

import { revalidateLogic, useForm } from "@tanstack/react-form";
import { useQuery } from "@tanstack/react-query";

import { useState } from "react";

import { contactAddressText } from "./contact-address";
import { useRecordFields } from "./records/use-record-fields";
import type { getContact } from "@/api/contacts/requests";
import { useAgentAction } from "@/components/agents/prompts/use-agent-action";
import { formText } from "@/components/auth/form-values";
import { ContactMeetings } from "@/components/calendar/contact/contact-meetings";
import { RecordDetail } from "@/components/contacts/records/detail/record-detail";
import { useRecordDetail } from "@/components/contacts/records/detail/use-record-detail";
import { ContentNotice } from "@/components/feedback/content-notice";
import { ConfirmDialog } from "@/components/feedback/dialogs/confirm-dialog";
import { FormDialog } from "@/components/feedback/dialogs/form-dialog";
import { FormTextField } from "@/components/forms/form-text-field";
import { NativeField } from "@/components/forms/native-form";
import { SelectField } from "@/components/forms/select-field";
import { NewInteraction } from "@/components/interactions/editor/interaction-dialogs";
import { newInteractionPrompt } from "@/components/interactions/editor/interaction-prompt";
import { PublishInteraction } from "@/components/interactions/editor/publish-interaction";
import { RecordOverlayLink } from "@/components/interactions/interaction-link";
import { InteractionHistory } from "@/components/interactions/timeline/interaction-history";
import { useInteractionFields } from "@/components/interactions/use-interaction-fields";
import { RowAction, RowActions } from "@/components/layout/actions/row-actions";
import { Property, recordRows } from "@/components/layout/record-section";
import { DomainLink } from "@/components/links/domain-link";
import { PanelSection } from "@/components/records/panel/panel-section";
import { RecordPicker } from "@/components/records/record-picker";
import { RelatedPanel } from "@/components/records/related/related-panel";
import { Item, ItemActions, ItemContent, ItemMedia } from "@/components/ui/item";
import { TextLink } from "@/components/ui/text-link";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { recordPrompt } from "@/lib/agents/action-prompt";
import { useContactMutation } from "@/queries/contacts/mutations";
import { contactOptions } from "@/queries/contacts/options";
import { interactionsOptions } from "@/queries/context/interactions";
import { AtSign, Building2, Mail, Pencil, Phone, Trash2 } from "lucide-react";

type Identifier = Awaited<ReturnType<typeof getContact>>["identifiers"][number];

export function ContactDetail({ entityId }: { entityId: string }) {
  const { organizationId } = useWorkspaceScope();
  const query = useQuery(contactOptions(organizationId, entityId));
  const { read } = useRecordFields("contact");
  const interactions = useInteractionFields();
  const askAgent = useAgentAction();
  const history = useQuery({
    ...interactionsOptions(organizationId, entityId),
    retryOnMount: false,
  });
  const { data, fallback, detail } = useRecordDetail(
    "contacts",
    organizationId,
    entityId,
    query,
    history.isFetched,
  );
  if (!data) return fallback;
  const { dialog, open, close } = detail;
  const { profile, affiliations, level } = data;
  const archived = !!data.archivedAt;
  const capabilities = contactRecordCapabilities({ level, archived });
  const canEdit = capabilities.canEdit;
  const contact = { contactEntityId: entityId, name: profile.displayName };
  const primary =
    affiliations.find(({ affiliation }) => affiliation.isPrimary) ?? affiliations.at(0);
  const addresses = data.addresses
    .map((address) => ({
      id: address.id,
      label: address.label || "Address",
      text: contactAddressText(address),
    }))
    .filter((address) => address.text);
  return (
    <>
      <RecordDetail
        {...detail}
        editor={{ kind: "contacts", record: profile }}
        discussionActions={
          canEdit && <PublishInteraction contact={contact} available={interactions.create} />
        }
        name={profile.displayName}
        subtitle={
          primary && (
            <>
              {primary.affiliation.title && `${primary.affiliation.title} at `}
              <RecordOverlayLink
                entityId={primary.company.entityId}
                className="text-foreground underline-offset-4 hover:underline"
              >
                {primary.company.name}
              </RecordOverlayLink>
            </>
          )
        }
        summary={read("notes") ? profile.notes : undefined}
        archived={archived}
        capabilities={capabilities}
        properties={
          (data.urls.length > 0 || addresses.length > 0) && (
            <>
              {data.urls.map((url) => (
                <Property key={url.id} label={url.label || "Website"}>
                  <DomainLink variant="quiet" href={url.url} overflow="truncate">
                    {url.url}
                  </DomainLink>
                </Property>
              ))}
              {addresses.map((address) => (
                <Property key={address.id} label={address.label}>
                  <span className="wrap-anywhere whitespace-pre-line">{address.text}</span>
                </Property>
              ))}
            </>
          )
        }
      >
        <ContactMethods
          contactEntityId={entityId}
          contactName={profile.displayName}
          identifiers={data.identifiers}
          canEdit={canEdit}
        />
        <RelatedPanel
          entityId={entityId}
          show="structure"
          structureTitle="Companies"
          excludeStructureTypes={["contact_interaction"]}
          structureCreate={
            canEdit && {
              label: "Link company",
              icon: Building2,
              onClick: () => open("affiliation"),
            }
          }
          renderStructureDescription={(record) => {
            const entry = affiliations.find(({ company }) => company.entityId === record.entityId);
            if (!entry) return undefined;
            return (
              [entry.affiliation.title, entry.affiliation.isPrimary && "Primary"]
                .filter(Boolean)
                .join(" · ") || undefined
            );
          }}
        />
        <InteractionHistory
          contactEntityId={entityId}
          canEdit={canEdit}
          onCreate={
            canEdit && interactions.create
              ? () => askAgent(newInteractionPrompt(contact), () => open("interaction"))
              : undefined
          }
        />
        <ContactMeetings contactEntityId={entityId} />
      </RecordDetail>
      {dialog === "interaction" && <NewInteraction contact={contact} onClose={close} />}
      {dialog === "affiliation" && <AffiliationEditor contactEntityId={entityId} onClose={close} />}
    </>
  );
}

function AffiliationEditor({
  contactEntityId,
  onClose,
}: {
  contactEntityId: string;
  onClose: () => void;
}) {
  const { organizationId } = useWorkspaceScope();
  const mutation = useContactMutation(organizationId);
  const [companyId, setCompanyId] = useState("");
  return (
    <FormDialog
      title="Link company"
      description="Linking does not change access or move interaction history."
      saveLabel="Link company"
      nativeValidation
      disabled={!companyId}
      pending={mutation.isPending}
      error={mutation.error}
      errorDescription="Couldn’t link this company. Check that neither record is archived."
      onClose={onClose}
      onSubmit={(form) =>
        mutation.mutate(
          {
            action: "setAffiliation",
            organizationId,
            contactEntityId,
            companyEntityId: companyId,
            title: formText(form, "title").trim(),
            isPrimary: false,
          },
          { onSuccess: onClose },
        )
      }
    >
      <RecordPicker kinds={["company"]} label="Company" value={companyId} onChange={setCompanyId} />
      <NativeField id="affiliation-title" name="title" label="Role or title" maxLength={300} />
    </FormDialog>
  );
}

function ContactMethods({
  contactEntityId,
  contactName,
  identifiers,
  canEdit,
}: {
  contactEntityId: string;
  contactName: string;
  identifiers: Identifier[];
  canEdit: boolean;
}) {
  const { organizationId } = useWorkspaceScope();
  const [dialog, setDialog] = useState<
    { kind: "edit"; record?: Identifier } | { kind: "remove"; record: Identifier } | null
  >(null);
  const mutation = useContactMutation(organizationId);
  const askAgent = useAgentAction();
  const close = () => setDialog(null);
  const editMethod = (record?: Identifier) =>
    askAgent(
      recordPrompt("contact", contactEntityId, contactName, (token) =>
        record
          ? `Update the ${record.type} ${JSON.stringify(record.value)} (detail ID: ${record.id}) on ${token}. Changes: `
          : `Add a contact method to ${token}. Email or phone, label and whether it is primary: `,
      ),
      () => setDialog({ kind: "edit", record }),
    );
  return (
    <PanelSection
      id="contactMethods"
      empty={!identifiers.length}
      create={canEdit && { label: "Add contact method", icon: AtSign, onClick: () => editMethod() }}
      overlay={
        <>
          {dialog?.kind === "edit" && (
            <ContactMethodEditor
              contactEntityId={contactEntityId}
              record={dialog.record}
              onClose={close}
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
              onClose={close}
              onConfirm={() =>
                mutation.mutate(
                  {
                    action: "removeIdentifier",
                    organizationId,
                    contactEntityId,
                    id: dialog.record.id,
                  },
                  { onSuccess: close },
                )
              }
            />
          )}
        </>
      }
      aria-label="Contact methods"
      title="Contact methods"
    >
      {!identifiers.length && (
        <ContentNotice variant="inline" title="No email addresses or phone numbers added" />
      )}
      <ul className={recordRows}>
        {identifiers.map((id) => {
          const isEmail = id.type === "email";
          const Icon = isEmail ? Mail : Phone;
          const display = id.extension ? `${id.value} ext. ${id.extension}` : id.value;
          const href = isEmail
            ? `mailto:${id.value}`
            : `tel:${id.value}${id.extension ? `;ext=${id.extension}` : ""}`;
          return (
            <Item key={id.id} asChild size="xs">
              <li className="group/row">
                <ItemMedia>
                  <Icon aria-hidden="true" className="size-3.5 text-muted-foreground" />
                </ItemMedia>
                <ItemContent>
                  <div className="flex min-w-0 flex-wrap items-baseline gap-x-2">
                    <span className="contents md:hidden">
                      <TextLink overflow="wrap" href={href}>
                        {display}
                      </TextLink>
                    </span>
                    <p className="hidden wrap-anywhere md:block">{display}</p>
                    <span className="text-xs text-muted-foreground">
                      {id.label || (isEmail ? "Email" : "Phone")}
                      {id.isPrimary ? " · Primary" : ""}
                    </span>
                  </div>
                </ItemContent>
                {canEdit && (
                  <div className="-my-1">
                    <ItemActions>
                      <RowActions label="Contact method actions">
                        <RowAction label="Edit contact method" onClick={() => editMethod(id)}>
                          <Pencil aria-hidden />
                        </RowAction>
                        <RowAction
                          label="Remove contact method"
                          destructive
                          onClick={() => {
                            mutation.reset();
                            setDialog({ kind: "remove", record: id });
                          }}
                        >
                          <Trash2 aria-hidden />
                        </RowAction>
                      </RowActions>
                    </ItemActions>
                  </div>
                )}
              </li>
            </Item>
          );
        })}
      </ul>
    </PanelSection>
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
  const mutation = useContactMutation(organizationId);
  const defaultValues: ContactIdentifierFormValues = {
    type: record?.type ?? "email",
    value: record?.value ?? "",
    label: record?.label ?? "",
  };
  const form = useForm({
    defaultValues,
    validationLogic: revalidateLogic({ mode: "blur", modeAfterSubmission: "change" }),
    validators: { onDynamic: contactIdentifierFormSchema },
    onSubmit: ({ value }) => {
      const fields = {
        organizationId,
        contactEntityId,
        ...toContactIdentifierFields(value),
        extension: record?.extension ?? null,
        isPrimary: record?.isPrimary ?? false,
      };
      mutation.mutate(
        record
          ? { action: "updateIdentifier", id: record.id, ...fields }
          : { action: "addIdentifier", ...fields },
        { onSuccess: onClose },
      );
    },
  });
  return (
    <FormDialog
      title={record ? "Edit contact method" : "New contact method"}
      description="Contact details do not create a user, invite anyone, or merge matching contacts."
      saveLabel={record ? "Save" : "Create contact method"}
      pending={mutation.isPending}
      error={mutation.error}
      errorDescription="Couldn’t save this contact method. Check the email address or international phone number."
      onClose={onClose}
      onSubmit={() => void form.handleSubmit()}
    >
      <form.Field name="type">
        {(field) => (
          <SelectField
            label="Type"
            value={field.state.value}
            onChange={field.handleChange}
            onBlur={field.handleBlur}
            options={[
              { value: "email", label: "Email" },
              { value: "phone", label: "Phone" },
            ]}
          />
        )}
      </form.Field>
      <form.Subscribe selector={(state) => state.values.type}>
        {(type) => (
          <form.Field name="value">
            {(field) => (
              <FormTextField
                field={field}
                id="contact-method-value"
                label={type === "email" ? "Email address" : "Phone number"}
                type={type === "email" ? "email" : "tel"}
                description={
                  type === "phone"
                    ? "Use the international format with + and the country calling code."
                    : undefined
                }
                aria-required
                maxLength={1000}
              />
            )}
          </form.Field>
        )}
      </form.Subscribe>
      <form.Field name="label">
        {(field) => (
          <FormTextField
            field={field}
            id="contact-method-label"
            label="Label"
            placeholder="For example: Work"
            maxLength={1000}
          />
        )}
      </form.Field>
    </FormDialog>
  );
}
