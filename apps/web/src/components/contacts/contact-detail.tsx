import { crmRecordCapabilities } from "@substrate/contracts/access/capabilities";

import { useQuery } from "@tanstack/react-query";

import { useState } from "react";

import { AffiliationEditor } from "./affiliation-editor";
import { ContactMethods } from "./contact-methods";
import { RecordAttachments } from "@/components/attachments/record-attachments";
import { ContactMeetings } from "@/components/calendar/contact/contact-meetings";
import { RecordDiscussion } from "@/components/context/discussions/record-discussion";
import { WorkDiscussions } from "@/components/context/discussions/work-discussions";
import { InteractionEditor } from "@/components/interactions/interaction-editor";
import { InteractionHistory } from "@/components/interactions/interaction-history";
import {
  ParticipantsField,
  type ParticipantChoice,
} from "@/components/interactions/participants-field";
import { PublishInteraction } from "@/components/interactions/publish-interaction";
import { Property, RecordSectionAction } from "@/components/layout/record-section";
import { FollowUps } from "@/components/records/follow-ups";
import { RecordActivity } from "@/components/records/record-activity";
import type { RecordChangeDialog } from "@/components/records/record-change-dialog";
import { RecordChangeDialogs } from "@/components/records/record-change-dialogs";
import { RecordDetailView, RecordDetailLoading } from "@/components/records/record-detail-view";
import type { RecordDraft } from "@/components/records/record-editor";
import { crmResource } from "@/components/records/record-resource";
import { RelatedPanel } from "@/components/records/related-panel";
import { TextLink } from "@/components/ui/text-link";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { contactOptions } from "@/queries/contacts/options";
import { interactionsOptions } from "@/queries/context/interactions";
import { useRecordSectionsPending } from "@/queries/records/detail-readiness";
import { useRecordMutation } from "@/queries/records/mutations";
import { Plus } from "lucide-react";

type ContactDialog = RecordChangeDialog | "interaction" | "affiliation";

export function ContactDetail({ entityId }: { entityId: string }) {
  const { organizationId } = useWorkspaceScope();
  const query = useQuery(contactOptions(organizationId, entityId));
  const sectionsPending = useRecordSectionsPending(organizationId, entityId);
  const history = useQuery({
    ...interactionsOptions(organizationId, entityId),
    retryOnMount: false,
  });
  const mutation = useRecordMutation(organizationId, "contacts");
  const [dialog, setDialog] = useState<ContactDialog | null>(null);
  const { data, fallback, staleNotice } = crmResource(
    query,
    <RecordDetailLoading kind="contacts" />,
    "contact",
  );
  if (!data) return fallback;
  if (sectionsPending || !history.isFetched) return <RecordDetailLoading kind="contacts" />;
  const { profile, affiliations, level } = data;
  const archived = !!data.archivedAt;
  const capabilities = crmRecordCapabilities({ level, archived });
  const canChange = capabilities.canEdit;
  const open = (next: NonNullable<typeof dialog>) => {
    mutation.reset();
    setDialog(next);
  };
  return (
    <>
      <RecordDetailView
        entityId={entityId}
        kind="contacts"
        notice={staleNotice}
        name={profile.displayName}
        summary={profile.notes}
        archived={archived}
        capabilities={capabilities}
        onEdit={() => open("edit")}
        onArchive={() => open("archive")}
        properties={
          data.urls.length > 0 &&
          data.urls.map((url) => (
            <Property key={url.id} label={url.label || "Website"}>
              <TextLink variant="quiet" href={url.url} className="min-w-0 truncate">
                {url.url}
              </TextLink>
            </Property>
          ))
        }
      >
        <RelatedPanel
          entityId={entityId}
          canEdit={canChange}
          structureActions={
            canChange && (
              <RecordSectionAction label="Link company" onClick={() => open("affiliation")}>
                <Plus aria-hidden="true" />
              </RecordSectionAction>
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
        <ContactMethods
          contactEntityId={entityId}
          identifiers={data.identifiers}
          canEdit={canChange}
        />
        <InteractionHistory
          contactEntityId={entityId}
          canEdit={canChange}
          onCreate={canChange ? () => open("interaction") : undefined}
        />
        <ContactMeetings contactEntityId={entityId} />
        <FollowUps entityId={entityId} canCreate={canChange} />
        <RecordAttachments entityType="contact" entityId={entityId} canEdit={canChange} />
        <RecordDiscussion entityId={entityId} archived={archived} />
        <WorkDiscussions entityId={entityId} sourceType="contact">
          {canChange && (
            <PublishInteraction
              contact={{ contactEntityId: entityId, name: profile.displayName }}
            />
          )}
        </WorkDiscussions>
        <RecordActivity entityId={entityId} />
      </RecordDetailView>
      <ContactDialogs
        dialog={dialog}
        entityId={entityId}
        profile={profile}
        archived={archived}
        mutation={mutation}
        onClose={() => setDialog(null)}
      />
    </>
  );
}

function ContactDialogs({
  dialog,
  entityId,
  profile,
  archived,
  mutation,
  onClose,
}: {
  dialog: ContactDialog | null;
  entityId: string;
  profile: RecordDraft & { displayName: string };
  archived: boolean;
  mutation: ReturnType<typeof useRecordMutation>;
  onClose: () => void;
}) {
  if (!dialog) return null;
  if (dialog === "interaction")
    return (
      <ContactInteraction
        contact={{ contactEntityId: entityId, name: profile.displayName }}
        mutation={mutation}
        onClose={onClose}
      />
    );
  if (dialog === "affiliation")
    return <AffiliationEditor contactEntityId={entityId} onClose={onClose} />;
  return (
    <RecordChangeDialogs
      dialog={dialog}
      kind="contacts"
      entityId={entityId}
      name={profile.displayName}
      archived={archived}
      record={profile}
      onClose={onClose}
    />
  );
}

/** A new interaction that starts with this contact; others who took part can be added. */
function ContactInteraction({
  contact,
  mutation,
  onClose,
}: {
  contact: ParticipantChoice;
  mutation: ReturnType<typeof useRecordMutation>;
  onClose: () => void;
}) {
  const { organizationId } = useWorkspaceScope();
  const [participants, setParticipants] = useState([contact]);
  return (
    <InteractionEditor
      pending={mutation.isPending}
      error={mutation.error}
      canSubmit={participants.length > 0}
      contactField={<ParticipantsField value={participants} onChange={setParticipants} />}
      onClose={onClose}
      onSubmit={(draft) =>
        mutation.mutate(
          {
            action: "createInteraction",
            organizationId,
            participants: participants.map((participant) => participant.contactEntityId),
            ...draft,
          },
          { onSuccess: onClose },
        )
      }
    />
  );
}
