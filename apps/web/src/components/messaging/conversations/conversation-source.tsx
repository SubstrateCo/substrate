import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";

import { discussionConversationName } from "@/components/context/discussions/conversation-name";
import { entityKinds } from "@/components/context/entity-kinds";
import { CrmRecordSheet } from "@/components/crm/deals/deal-detail";
import { RecordOverlayLink } from "@/components/interactions/interaction-link";
import { TaskRecordSheet } from "@/components/tasks/detail/task-record-sheet";
import { useOrganizationApps } from "@/components/workspace/apps/organization-apps-context";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import type { Conversation } from "@/lib/messaging/conversations";
import { messageLink, recordLink, type MessageSource } from "@/lib/navigation/record-links";
import { companyOptions, contactOptions } from "@/queries/contacts/options";
import { relatedContextOptions } from "@/queries/context/links";
import { dealOptions } from "@/queries/crm/options";
import { conversationsQueryOptions } from "@/queries/messaging/options";
import { MessagesSquare } from "lucide-react";

const linkClassName =
  "underline decoration-muted-foreground underline-offset-4 hover:text-muted-foreground";

function RecordSheetLink({ children }: { children: string }) {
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
    <nav
      aria-label="Opened from"
      className="flex h-9 shrink-0 items-center gap-1.5 border-b px-4 text-xs text-muted-foreground [&_svg]:size-3.5 [&_svg]:shrink-0"
    >
      <Icon aria-hidden="true" />
      <span className="shrink-0">{`From ${label.toLowerCase()}`}</span>
      <span className="min-w-0 truncate text-foreground">
        <SourceLink source={source} name={name} />
      </span>
    </nav>
  );
}

function SourceLink({ source, name }: { source: MessageSource; name: string }) {
  if (source.type === "contact")
    return (
      <RecordOverlayLink entityId={source.entityId} className={linkClassName}>
        {name}
      </RecordOverlayLink>
    );
  if (source.type === "company")
    return (
      <Link
        to="."
        search={(previous) => ({ ...previous, record: source.entityId })}
        resetScroll={false}
        className={linkClassName}
      >
        {name}
      </Link>
    );
  return <RecordSheetLink>{name}</RecordSheetLink>;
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

/**
 * The message a record discussion's record was created from, with a link that opens its thread.
 * Shown only when the reader can open that message.
 */
export function DiscussionOrigin({ subject }: { subject: Subject }) {
  const { organizationId } = useWorkspaceScope();
  const related = useQuery(relatedContextOptions(organizationId, subject.entityId));
  const conversations = useQuery(conversationsQueryOptions(organizationId));
  const origin = related.data?.find((item) => item.purpose === "source");
  if (!origin) return null;
  const conversation = conversations.data?.find((entry) => entry.id === origin.conversationId);
  return (
    <nav
      aria-label="Created from"
      className="flex h-9 shrink-0 items-center gap-1.5 border-b px-4 text-xs text-muted-foreground [&_svg]:size-3.5 [&_svg]:shrink-0"
    >
      <MessagesSquare aria-hidden="true" />
      <span className="shrink-0">Created from</span>
      <span className="min-w-0 truncate text-foreground">
        <Link
          {...messageLink(organizationId, origin.conversationId, origin.messageId)}
          className={linkClassName}
        >
          {discussionConversationName({ ...origin, conversationKind: conversation?.kind })}
        </Link>
      </span>
    </nav>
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
