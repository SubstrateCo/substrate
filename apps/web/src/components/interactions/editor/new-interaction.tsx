import { toInteractionInput } from "@substrate/contracts/context/interaction-forms";

import { InteractionEditor } from "@/components/interactions/editor/interaction-editor";
import type { ParticipantChoice } from "@/components/interactions/editor/participants-field";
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
  const mutation = useInteractionMutation(organizationId);
  return (
    <InteractionEditor
      pending={mutation.isPending}
      error={mutation.error}
      participants={contact ? [contact] : []}
      onClose={onClose}
      onSubmit={(values) =>
        mutation.mutate(
          { action: "createInteraction", organizationId, ...toInteractionInput(values) },
          { onSuccess: onClose },
        )
      }
    />
  );
}
