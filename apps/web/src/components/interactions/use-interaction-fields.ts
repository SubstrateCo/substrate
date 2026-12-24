import { interactionFields } from "./interaction-availability";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { useFieldAvailability } from "@/queries/objects/availability";

export function useInteractionFields() {
  const { organizationId, userId } = useWorkspaceScope();
  const state = useFieldAvailability({ organizationId, userId, objectKey: "contact_interaction" });
  return {
    ...interactionFields(
      (id, operation) => state.status === "ready" && state.supports(id, operation),
    ),
    loading: state.status === "loading",
  };
}
