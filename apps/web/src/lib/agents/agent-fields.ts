import {
  defaultExecutionLimits,
  saveAgentInput,
  type ExecutionLimits,
} from "@substrate/contracts/agents";

import { z } from "zod";

export function limitsChanged(
  a: ExecutionLimits = defaultExecutionLimits,
  b: ExecutionLimits = defaultExecutionLimits,
) {
  return (
    a.starts !== b.starts ||
    a.tools !== b.tools ||
    a.minutes !== b.minutes ||
    a.proposals !== b.proposals ||
    a.reviewedProposals !== b.reviewedProposals
  );
}

/** The agent's saved fields, with the name messages the forms show. */
export const agentFields = saveAgentInput.extend({
  name: z
    .string()
    .trim()
    .min(1, "Enter an agent name.")
    .max(200, "Use an agent name of 200 characters or fewer."),
});
