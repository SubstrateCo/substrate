import { crmRecordCapabilities } from "@substrate/contracts/access/capabilities";

import { useQuery } from "@tanstack/react-query";

import { useState } from "react";

import { AffiliationEditor } from "./affiliation-editor";
import { ContactMethods } from "./contact-methods";
import { RecordAttachments } from "@/components/attachments/record-attachments";
import { ContactMeetings } from "@/components/calendar/contact/contact-meetings";
import { RecordDiscussion } from "@/components/context/discussions/record-discussion";
import { WorkDiscussions } from "@/components/context/discussions/work-discussions";
import { NewInteraction } from "@/components/interactions/editor/new-interaction";
import { PublishInteraction } from "@/components/interactions/editor/publish-interaction";
import { InteractionHistory } from "@/components/interactions/timeline/interaction-history";
import { Property, RecordSectionAction } from "@/components/layout/record-section";
import { DomainLink } from "@/components/links/domain-link";
import type { RecordChangeDialog } from "@/components/records/changes/record-change-dialog";
import { RecordChangeDialogs } from "@/components/records/changes/record-change-dialogs";
import type { RecordDraft } from "@/components/records/changes/record-editor";
import { FollowUps } from "@/components/records/detail/follow-ups";
import { RecordActivity } from "@/components/records/detail/record-activity";
import {
  RecordDetailView,
  RecordDetailLoading,
} from "@/components/records/detail/record-detail-view";
import { crmResource } from "@/components/records/detail/record-resource";
import { RelatedPanel } from "@/components/records/related/related-panel";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { contactOptions } from "@/queries/contacts/options";
import { interactionsOptions } from "@/queries/context/interactions";
import { useRecordSectionsPending } from "@/queries/records/detail-readiness";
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
        <RelatedPanel
          entityId={entityId}
          canEdit={canChange}
          structureActions={
            canChange && (
              <RecordSectionAction label="Link company" onClick={() => setDialog("affiliation")}>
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
          onCreate={canChange ? () => setDialog("interaction") : undefined}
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
  onClose,
}: {
  dialog: ContactDialog | null;
  entityId: string;
  profile: RecordDraft & { displayName: string };
  archived: boolean;
  onClose: () => void;
}) {
  if (!dialog) return null;
  if (dialog === "interaction")
    return (
      <NewInteraction
        contact={{ contactEntityId: entityId, name: profile.displayName }}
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
