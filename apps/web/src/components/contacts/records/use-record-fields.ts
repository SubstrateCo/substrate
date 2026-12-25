import type { contactRecordTypes } from "@substrate/contracts/contacts/records";

import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { useFieldAvailability } from "@/queries/objects/availability";

export function useRecordFields(
  objectKey: Exclude<keyof typeof contactRecordTypes, "contact_interaction">,
) {
  const { organizationId, userId } = useWorkspaceScope();
  const state = useFieldAvailability({ organizationId, userId, objectKey });
  const read = (id: string) => state.status === "ready" && state.supports(id, "read");
  const write = (id: string) =>
    state.status === "ready" && state.supports(id, "read") && state.supports(id, "write");
  return { read, write, loading: state.status === "loading" };
}
