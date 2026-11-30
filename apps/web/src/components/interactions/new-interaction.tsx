import { useState } from "react";

import { InteractionEditor } from "@/components/interactions/interaction-editor";
import {
  ParticipantsField,
  type ParticipantChoice,
} from "@/components/interactions/participants-field";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { useInteractionMutation } from "@/queries/context/interactions";

export function NewInteraction({
  contact,
  onClose,
}: {
  /** The contact the interaction starts with, such as the one whose page is open. */
  contact?: ParticipantChoice;
  onClose: () => void;
}) {
  const { organizationId } = useWorkspaceScope();
  const [participants, setParticipants] = useState<ParticipantChoice[]>(contact ? [contact] : []);
  const mutation = useInteractionMutation(organizationId);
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
