import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";

import { ConversationSourceBar } from "./conversation-header";
import { ContactLink } from "@/components/contacts/contact-link";
import { entityKinds } from "@/components/context/entity-kinds";
import { CrmRecordSheet } from "@/components/crm/crm-record-sheet";
import { TaskRecordSheet } from "@/components/tasks/detail/task-record-sheet";
import { useOrganizationApps } from "@/components/workspace/organization-apps-context";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import type { Conversation } from "@/lib/messaging/conversations";
import { recordLink, type MessageSource } from "@/lib/navigation/record-links";
import { companyOptions, contactOptions } from "@/queries/contacts/options";
import { dealOptions } from "@/queries/crm/options";

const linkClassName =
  "underline decoration-muted-foreground underline-offset-4 hover:text-muted-foreground";

export function RecordSheetLink({ children }: { children: string }) {
  return (
    <Link
      to="/messages"
      search={(previous) => ({ ...previous, sheet: true })}
      resetScroll={false}
      className={linkClassName}
    >
      {children}
    </Link>
  );
}

export function ConversationSource({ source }: { source: MessageSource }) {
  const crm = useOrganizationApps().enabled("crm");
  // Contacts and companies are core; a deal source needs the CRM app.
  const shown = source.type !== "deal" || crm;
  const name = useSourceName(source, shown);
  if (!shown || !name) return null;
  const { icon: Icon, label } = entityKinds[source.type];
  return (
    <ConversationSourceBar
      icon={<Icon aria-hidden="true" />}
      label={`From ${label.toLowerCase()}`}
      link={<SourceLink source={source} name={name} />}
    />
  );
}

function SourceLink({ source, name }: { source: MessageSource; name: string }) {
  if (source.type === "contact")
    return (
      <ContactLink entityId={source.entityId} className={linkClassName}>
        {name}
      </ContactLink>
    );
  if (source.type === "company")
    return <CompanySourceLink entityId={source.entityId}>{name}</CompanySourceLink>;
  return <RecordSheetLink>{name}</RecordSheetLink>;
}

function CompanySourceLink({ entityId, children }: { entityId: string; children: string }) {
  return (
    <Link
      to="."
      search={(previous) => ({ ...previous, record: entityId })}
      resetScroll={false}
      className={linkClassName}
    >
      {children}
    </Link>
  );
}

function useSourceName(source: MessageSource, enabled: boolean) {
  const { organizationId } = useWorkspaceScope();
  const deal = useQuery({
    ...dealOptions(organizationId, source.entityId),
    enabled: enabled && source.type === "deal",
  });
  const company = useQuery({
    ...companyOptions(organizationId, source.entityId),
    enabled: enabled && source.type === "company",
  });
  const contact = useQuery({
    ...contactOptions(organizationId, source.entityId),
    enabled: enabled && source.type === "contact",
  });
  if (source.type === "deal") return deal.data?.deal.title;
  if (source.type === "company") return company.data?.company.name;
  return contact.data?.profile.displayName;
}

type Subject = NonNullable<Conversation["subject"]>;

/** The CRM record a sheet over the conversation shows: the discussion's record or the source. */
function crmSheetRecord(subject: Subject | null, source?: MessageSource) {
  if (subject?.entityType === "deal")
    return { kind: subject.entityType, entityId: subject.entityId };
  if (subject || source?.type !== "deal") return null;
  return { kind: source.type, entityId: source.entityId };
}

/** The icon of a record discussion's record. */
export function DiscussionSubjectIcon({ subject }: { subject: Subject }) {
  const { icon: Icon } = entityKinds[subject.entityType];
  return <Icon aria-hidden="true" />;
}

/**
 * A link to a record discussion's record. Tasks and deals open in a sheet over the
 * conversation; other records open their own page.
 */
export function DiscussionSubjectLink({ subject }: { subject: Subject }) {
  const crm = useOrganizationApps().enabled("crm");
  const { organizationId } = useWorkspaceScope();
  const inSheet =
    (subject.entityType === "task" && !!subject.location) || (crm && !!crmSheetRecord(subject));
  if (inSheet) return <RecordSheetLink>{subject.title}</RecordSheetLink>;
  return (
    <Link {...recordLink(organizationId, subject)} className={linkClassName}>
      {subject.title}
    </Link>
  );
}

export function ConversationRecordSheet({
  conversation,
  source,
  open,
  onClose,
}: {
  conversation: Conversation;
  source?: MessageSource;
  open: boolean;
  onClose: () => void;
}) {
  const crm = useOrganizationApps().enabled("crm");
  const { subject } = conversation;
  if (subject?.entityType === "task" && subject.location)
    return (
      <TaskRecordSheet
        open={open}
        task={{ projectEntityId: subject.location, taskEntityId: subject.entityId }}
        onClose={onClose}
      />
    );
  const record = crmSheetRecord(subject, source);
  if (!crm || !record) return null;
  return <CrmRecordSheet record={open ? record : null} onClose={onClose} />;
}
