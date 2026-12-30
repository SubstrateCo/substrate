import { workspaceInput } from "../workspace.ts";
import { z } from "zod";

const workspaceLevel = z.enum(["view", "edit"]).nullable();
export const audienceRequest = workspaceInput.extend({ entityId: z.uuid() });
export const changeAudience = audienceRequest.extend({
  expectedWorkspaceLevel: workspaceLevel,
  workspaceLevel,
});
export type AudienceChange = Omit<z.infer<typeof changeAudience>, "organizationId" | "entityId">;
