import { workspaceInput } from "./workspace";
import { z } from "zod";

export const connectionInviteInput = workspaceInput.extend({ email: z.email().max(320) });
export const connectionActionInput = workspaceInput.extend({ invitationId: z.uuid() });
export const connectionDisconnectInput = workspaceInput.extend({
  connectionId: z.uuid(),
});
