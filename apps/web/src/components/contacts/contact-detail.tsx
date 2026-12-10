import { crmRecordCapabilities } from "@substrate/contracts/access/capabilities";
import {
  affiliationFormSchema,
  contactIdentifierFormSchema,
  toContactIdentifierFields,
  type ContactIdentifierFormValues,
} from "@substrate/contracts/contacts/forms";

import { revalidateLogic, useForm } from "@tanstack/react-form";
import { useQuery } from "@tanstack/react-query";

import { useState } from "react";

import type { getContact } from "@/api/contacts/requests";
import { RecordAttachments } from "@/components/attachments/record-attachments";
import { ContactMeetings } from "@/components/calendar/contact/contact-meetings";
import { RecordDiscussion } from "@/components/context/discussions/record-discussion";
import { WorkDiscussions } from "@/components/context/discussions/work-discussions";
import { ContentNotice } from "@/components/feedback/content-notice";
import { ConfirmDialog } from "@/components/feedback/dialogs/confirm-dialog";
import { FormDialog } from "@/components/feedback/dialogs/form-dialog";
import { FormTextField } from "@/components/forms/form-text-field";
import { SelectField } from "@/components/forms/select-field";
import { NewInteraction } from "@/components/interactions/editor/interaction-dialogs";
import { PublishInteraction } from "@/components/interactions/editor/publish-interaction";
import { RecordOverlayLink } from "@/components/interactions/interaction-link";
import { InteractionHistory } from "@/components/interactions/timeline/interaction-history";
import { RowAction, RowActions } from "@/components/layout/actions/row-actions";
import { Property, RecordSectionAction, recordRows } from "@/components/layout/record-section";
import { DomainLink } from "@/components/links/domain-link";
import { RecordActivity } from "@/components/records/activity/record-activity";
import type { RecordChangeDialog } from "@/components/records/changes/record-change-dialog";
import { RecordChangeDialogs } from "@/components/records/changes/record-change-dialogs";
import { FollowUps } from "@/components/records/detail/follow-ups";
import {
  RecordDetailView,
  RecordDetailLoading,
} from "@/components/records/detail/record-detail-view";
import { crmResource } from "@/components/records/detail/record-resource";
import { useFollowUpIds, useFollowUpsEnabled } from "@/components/records/detail/use-follow-ups";
import { PanelAddAction, PanelSection } from "@/components/records/panel/panel-section";
import { RecordPicker } from "@/components/records/record-picker";
import { RelatedPanel } from "@/components/records/related/related-panel";
import { Item, ItemActions, ItemContent, ItemMedia } from "@/components/ui/item";
import { TextLink } from "@/components/ui/text-link";
import { useOrganizationApps } from "@/components/workspace/apps/organization-apps-context";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { useMediaQuery } from "@/hooks/use-media-query";
import { contactOptions } from "@/queries/contacts/options";
import { interactionsOptions } from "@/queries/context/interactions";
import { useRecordSectionsPending } from "@/queries/records/detail-readiness";
import { useRecordMutation } from "@/queries/records/mutations";
import { AtSign, Building2, Mail, Pencil, Phone, Plus, Trash2 } from "lucide-react";

type Identifier = Awaited<ReturnType<typeof getContact>>["identifiers"][number];

export function ContactDetail({ entityId }: { entityId: string }) {
  const { organizationId } = useWorkspaceScope();
  const query = useQuery(contactOptions(organizationId, entityId));
  const apps = useOrganizationApps();
  const followUps = useFollowUpsEnabled();
  const sectionsPending = useRecordSectionsPending(organizationId, entityId, true, true, {
    discussion: true,
    relatedContext: true,
    followUps,
    meetingsOf: apps.enabled("calendar") ? entityId : undefined,
  });
  const followUpIds = useFollowUpIds(entityId);
  const history = useQuery({
    ...interactionsOptions(organizationId, entityId),
    retryOnMount: false,
  });
  const [dialog, setDialog] = useState<RecordChangeDialog | "interaction" | "affiliation" | null>(
    null,
  );
  const { data, fallback } = crmResource(query, <RecordDetailLoading kind="contacts" />, "contact");
  if (!data) return fallback;
  if (sectionsPending || !history.isFetched) return <RecordDetailLoading kind="contacts" />;
  const { profile, affiliations, level } = data;
  const archived = !!data.archivedAt;
  const capabilities = crmRecordCapabilities({ level, archived });
  const canChange = capabilities.canEdit;
  const close = () => setDialog(null);
  const primary =
    affiliations.find(({ affiliation }) => affiliation.isPrimary) ?? affiliations.at(0);
  return (
    <>
      <RecordDetailView
        entityId={entityId}
        kind="contacts"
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
        summary={profile.notes}
        archived={archived}
        capabilities={capabilities}
        onEdit={() => setDialog("edit")}
        onArchive={() => setDialog("archive")}
        properties={
          data.urls.length > 0 &&
          data.urls.map((url) => (
            <Property key={url.id} label={url.label || "Website"}>
              <DomainLink variant="quiet" href={url.url} className="min-w-0 truncate">
                {url.url}
              </DomainLink>
            </Property>
          ))
        }
      >
        <ContactMethods
          contactEntityId={entityId}
          identifiers={data.identifiers}
          canEdit={canChange}
        />
        <RelatedPanel
          entityId={entityId}
          show="structure"
          structureTitle="Companies and deals"
          // Interaction history lists the contact's interactions.
          excludeStructureTypes={["contact_interaction"]}
          structureActions={
            canChange && (
              <RecordSectionAction label="Link company" onClick={() => setDialog("affiliation")}>
                <Plus aria-hidden="true" />
              </RecordSectionAction>
            )
          }
          structureAdd={
            canChange && (
              <PanelAddAction
                label="Link company"
                icon={<Building2 aria-hidden="true" />}
                onClick={() => setDialog("affiliation")}
              />
            )
          }
          renderStructureDescription={(record) => {
            const entry = affiliations.find(({ company }) => company.entityId === record.entityId);
            return (
              (entry &&
                [entry.affiliation.title, entry.affiliation.isPrimary ? "Primary" : ""]
                  .filter(Boolean)
                  .join(" · ")) ||
              undefined
            );
          }}
        />
        <InteractionHistory
          contactEntityId={entityId}
          canEdit={canChange}
          onCreate={canChange ? () => setDialog("interaction") : undefined}
        />
        <ContactMeetings contactEntityId={entityId} />
        <FollowUps entityId={entityId} canCreate={canChange} />
        <RecordAttachments entityType="contact" entityId={entityId} canEdit={canChange} />
        <RecordDiscussion entityId={entityId} archived={archived} />
        <WorkDiscussions
          entityId={entityId}
          sourceType="contact"
          actions={
            canChange && (
              <PublishInteraction
                contact={{ contactEntityId: entityId, name: profile.displayName }}
              />
            )
          }
        />
        <RelatedPanel
          entityId={entityId}
          show="links"
          canEdit={canChange}
          excludeLinkIds={followUpIds}
        />
        <RecordActivity entityId={entityId} />
      </RecordDetailView>
      {dialog === "interaction" && (
        <NewInteraction
          contact={{ contactEntityId: entityId, name: profile.displayName }}
          onClose={close}
        />
      )}
      {dialog === "affiliation" && <AffiliationEditor contactEntityId={entityId} onClose={close} />}
      {dialog && dialog !== "interaction" && dialog !== "affiliation" && (
        <RecordChangeDialogs
          dialog={dialog}
          kind="contacts"
          entityId={entityId}
          name={profile.displayName}
          archived={archived}
          record={profile}
          onClose={close}
        />
      )}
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
  const mutation = useRecordMutation(organizationId, "contacts");
  const form = useForm({
    defaultValues: { companyId: "", title: "" },
    validationLogic: revalidateLogic({ mode: "blur", modeAfterSubmission: "change" }),
    validators: { onDynamic: affiliationFormSchema },
    onSubmit: ({ value }) =>
      mutation.mutate(
        {
          action: "setAffiliation",
          organizationId,
          contactEntityId,
          companyEntityId: value.companyId,
          title: value.title.trim(),
          isPrimary: false,
        },
        { onSuccess: onClose },
      ),
  });
  return (
    <form.Subscribe selector={(state) => !state.values.companyId}>
      {(noCompany) => (
        <FormDialog
          title="Link company"
          description="Linking does not change access or move interaction history."
          saveLabel="Link company"
          disabled={noCompany}
          pending={mutation.isPending}
          error={mutation.error}
          errorDescription="Couldn’t link this company. Check that neither record is archived."
          onClose={onClose}
          onSubmit={() => void form.handleSubmit()}
        >
          <form.Field name="companyId">
            {(field) => (
              <RecordPicker
                kinds={["company"]}
                label="Company"
                value={field.state.value}
                onChange={(value) => field.handleChange(value)}
              />
            )}
          </form.Field>
          <form.Field name="title">
            {(field) => (
              <FormTextField
                field={field}
                id="affiliation-title"
                label="Role or title"
                maxLength={300}
              />
            )}
          </form.Field>
        </FormDialog>
      )}
    </form.Subscribe>
  );
}

function contactMethodHref(identifier: Identifier) {
  if (identifier.type === "email") return `mailto:${identifier.value}`;
  return `tel:${identifier.value}${identifier.extension ? `;ext=${identifier.extension}` : ""}`;
}

function ContactMethods({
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
    <PanelSection
      id="contactMethods"
      empty={!identifiers.length}
      add={
        canEdit && (
          <PanelAddAction
            label="Add contact method"
            icon={<AtSign aria-hidden="true" />}
            onClick={() => setDialog({ kind: "edit" })}
          />
        )
      }
      overlay={
        <>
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
                  {
                    action: "removeIdentifier",
                    organizationId,
                    contactEntityId,
                    id: dialog.record.id,
                  },
                  { onSuccess: () => setDialog(null) },
                )
              }
            />
          )}
        </>
      }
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
              <ItemMedia>
                {identifier.type === "email" ? (
                  <Mail aria-hidden="true" className="size-3.5 text-muted-foreground" />
                ) : (
                  <Phone aria-hidden="true" className="size-3.5 text-muted-foreground" />
                )}
              </ItemMedia>
              {/* One line per method: the value, then what kind of address it is. */}
              <ItemContent className="min-w-0">
                <div className="flex min-w-0 flex-wrap items-baseline gap-x-2">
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
                  <span className="text-xs text-muted-foreground">
                    {identifier.label || (identifier.type === "email" ? "Email" : "Phone")}
                    {identifier.isPrimary ? " · Primary" : ""}
                  </span>
                </div>
              </ItemContent>
              {canEdit && (
                <ItemActions className="-my-1">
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
  const mutation = useRecordMutation(organizationId, "contacts");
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
            onChange={(value) => field.handleChange(value)}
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
