import { Fragment } from "react";

import { ContactProfileLink } from "./interaction-link";
import { participantNames } from "./participant-names";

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
