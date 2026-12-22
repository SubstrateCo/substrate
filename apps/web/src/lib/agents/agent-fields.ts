import { saveAgentInput } from "@substrate/contracts/agents";

import { z } from "zod";

/** The agent's saved fields, with the name messages the forms show. */
export const agentFields = saveAgentInput.extend({
  name: z
    .string()
    .trim()
    .min(1, "Enter an agent name.")
    .max(200, "Use an agent name of 200 characters or fewer."),
});
