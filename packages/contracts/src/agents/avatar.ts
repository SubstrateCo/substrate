import { isAvatarCode } from "@substrate/agent-avatars/config";

import { z } from "zod";

/**
 * How an agent looks, as a short stored code such as `1a3f0c` (see `encodeAvatarCode` in
 * `@substrate/agent-avatars/config`). The code is fixed when the agent is created and changes
 * only when its owner picks a new look. Clients draw it with
 * `decodeAvatarCode(code)`.
 */
export const agentAvatarCode = z.string().refine(isAvatarCode, "Not an avatar code.");
export type AgentAvatarCode = z.infer<typeof agentAvatarCode>;
