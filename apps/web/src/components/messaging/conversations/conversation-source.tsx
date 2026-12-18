import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";

import type { ReactNode } from "react";

import { CrmRecordSheet } from "@/components/crm/deals/deal-detail";
import { discussionConversationName } from "@/components/discussions/conversation-name";
import { RecordOverlayLink } from "@/components/interactions/interaction-link";
import { entityKinds } from "@/components/records/entity-kinds";
import { TaskRecordSheet } from "@/components/tasks/detail/task-record-sheet";
import { useOrganizationApps } from "@/components/workspace/apps/organization-apps-context";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import type { Conversation } from "@/lib/messaging/conversations";
import { messageLink, recordLink, type MessageSource } from "@/lib/navigation/record-links";
import { recordLabelsOptions, relatedContextOptions } from "@/queries/context/links";
import { conversationsQueryOptions } from "@/queries/messaging/options";
import { MessagesSquare, type LucideIcon } from "lucide-react";

const linkClassName =
  "underline decoration-muted-foreground underline-offset-4 hover:text-muted-foreground";

function ConversationContextBar({
  ariaLabel,
  icon: Icon,
  prefix,
  children,
}: {
  ariaLabel: string;
  icon: LucideIcon;
  prefix: string;
  children: ReactNode;
}) {
  return (
    <nav
      aria-label={ariaLabel}
      className="flex h-9 shrink-0 items-center gap-1.5 border-b px-4 text-xs text-muted-foreground [&_svg]:size-3.5 [&_svg]:shrink-0"
    >
      <Icon aria-hidden="true" />
      <span className="shrink-0">{prefix}</span>
      <span className="min-w-0 truncate text-foreground">{children}</span>
    </nav>
  );
}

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
  const shown = source.type !== "deal" || crm;
  const name = useSourceName(source, shown);
  if (!shown || !name) return null;
  const { icon, label } = entityKinds[source.type];
  return (
    <ConversationContextBar
      ariaLabel="Opened from"
      icon={icon}
      prefix={`From ${label.toLowerCase()}`}
    >
      <SourceLink source={source} name={name} />
    </ConversationContextBar>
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
  const labels = useQuery(recordLabelsOptions(organizationId, enabled ? [source.entityId] : []));
  return labels.data?.find((label) => label.id === source.entityId)?.title;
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
  return <Icon aria-hidden="true" className="size-4 shrink-0" />;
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
    <ConversationContextBar ariaLabel="Created from" icon={MessagesSquare} prefix="Created from">
      <Link
        {...messageLink(organizationId, origin.conversationId, origin.messageId)}
        className={linkClassName}
      >
        {discussionConversationName({ ...origin, conversationKind: conversation?.kind })}
      </Link>
    </ConversationContextBar>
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
