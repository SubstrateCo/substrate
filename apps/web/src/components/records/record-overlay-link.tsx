import type { ComponentProps } from "react";

import { IntentLink } from "@/components/links/intent-link";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";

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
      })}
      resetScroll={false}
      {...props}
    />
  );
}
