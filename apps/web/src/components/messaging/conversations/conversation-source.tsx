import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";

import type { ReactNode } from "react";

import { discussionConversationName } from "@/components/discussions/conversation-name";
import { RecordOverlayLink } from "@/components/interactions/interaction-link";
import { entityKinds } from "@/components/records/entity-kinds";
import { TaskRecordSheet } from "@/components/tasks/detail/task-record-sheet";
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
  const name = useSourceName(source);
  if (!name) return null;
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
}

function useSourceName(source: MessageSource) {
  const { organizationId } = useWorkspaceScope();
  const labels = useQuery(recordLabelsOptions(organizationId, [source.entityId]));
  return labels.data?.find((label) => label.id === source.entityId)?.title;
}

type Subject = NonNullable<Conversation["subject"]>;

/** The icon of a record discussion's record. */
export function DiscussionSubjectIcon({ subject }: { subject: Subject }) {
  const { icon: Icon } = entityKinds[subject.entityType];
  return <Icon aria-hidden="true" className="size-4 shrink-0" />;
}

/**
 * A link to a record discussion's record. Tasks open in a sheet over the
 * conversation; other records open their own page.
 */
export function DiscussionSubjectLink({ subject }: { subject: Subject }) {
  const { organizationId } = useWorkspaceScope();
  const inSheet = subject.entityType === "task" && !!subject.location;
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
  open,
  onClose,
}: {
  conversation: Conversation;
  open: boolean;
  onClose: () => void;
}) {
  const { subject } = conversation;
  if (subject?.entityType === "task" && subject.location)
    return (
      <TaskRecordSheet
        open={open}
        task={{ projectEntityId: subject.location, taskEntityId: subject.entityId }}
        onClose={onClose}
      />
    );
  return null;
}
