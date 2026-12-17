import { Link } from "@tanstack/react-router";

import { Fragment, type ComponentProps, type ReactNode } from "react";

import { participantNames } from "./interaction-types";
import { ContentNotice } from "@/components/feedback/content-notice";
import { IntentLink } from "@/components/layout/navigation/intent-link";
import { Button } from "@/components/ui/button";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { UserRound } from "lucide-react";

/** Opens a record in the sheet over the current page. */
export function RecordOverlayLink({
  entityId,
  ...props
}: {
  entityId: string;
} & ComponentProps<"a">) {
  const { organizationId } = useWorkspaceScope();
  return (
    <IntentLink
      intent={{ organizationId, kind: "record", id: entityId }}
      to="."
      search={(previous) => ({
        ...previous,
        record: entityId,
        contactId: undefined,
        interactionId: undefined,
      })}
      resetScroll={false}
      {...props}
    />
  );
}

type InteractionsLinkProps = {
  children: ReactNode;
  className?: string;
  title?: string;
  "aria-label"?: string;
};

export function InteractionRecordLink({
  entityId,
  ...props
}: InteractionsLinkProps & { entityId: string }) {
  const { organizationId } = useWorkspaceScope();
  return (
    <IntentLink
      intent={{ organizationId, kind: "contact_interaction", id: entityId }}
      from="/interactions/"
      to="/interactions"
      search={(previous) => ({ ...previous, workspaceId: organizationId, recordId: entityId })}
      resetScroll={false}
      {...props}
    />
  );
}

export function ContactProfileLink({
  contactEntityId,
  allTime,
  ...props
}: InteractionsLinkProps & {
  contactEntityId: string;
  allTime?: boolean;
}) {
  const { organizationId } = useWorkspaceScope();
  return (
    <Link
      from="/interactions/"
      to="/interactions"
      search={(previous) => ({
        ...previous,
        workspaceId: organizationId,
        section: "person",
        profileId: contactEntityId,
        recordId: undefined,
        days: allTime ? "all" : previous.days,
      })}
      {...props}
    />
  );
}

/** Each readable participant as a link to their profile, separated by commas. */
export function ParticipantLinks({
  participants,
  className,
}: {
  participants: readonly { contactEntityId: string; name: string }[];
  className?: string;
}) {
  if (!participants.length) return <span>{participantNames(participants)}</span>;
  return (
    <span title={participantNames(participants)}>
      {participants.map((participant, index) => (
        <Fragment key={participant.contactEntityId}>
          {index > 0 && ", "}
          <ContactProfileLink contactEntityId={participant.contactEntityId} className={className}>
            {participant.name}
          </ContactProfileLink>
        </Fragment>
      ))}
    </span>
  );
}

export function OwnInteractionsNotice({ onShowEveryone }: { onShowEveryone: () => void }) {
  return (
    <ContentNotice
      title="You haven’t logged interactions in this period"
      icon={UserRound}
      description="Only interactions you logged are shown. Include your teammates’ interactions, or create one."
      action={
        <Button variant="outline" size="sm" onClick={onShowEveryone}>
          Show everyone’s interactions
        </Button>
      }
    />
  );
}
