import { organizationId } from "./workspace";
import { z } from "zod";

export const connectionWorkspaceInput = z.object({ organizationId });
export const connectionInviteInput = connectionWorkspaceInput.extend({ email: z.email().max(320) });
export const connectionActionInput = connectionWorkspaceInput.extend({ invitationId: z.uuid() });
export const connectionDisconnectInput = connectionWorkspaceInput.extend({
  connectionId: z.uuid(),
});
