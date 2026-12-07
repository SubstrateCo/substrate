import { z } from "zod";

export const invitationParams = z.object({ invitationId: z.string().min(1).max(200) });
