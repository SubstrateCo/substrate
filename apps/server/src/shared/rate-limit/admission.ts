import { mcpTools, type ServerToolName } from "@substrate/contracts/agent-tools/tools";
import type { JsonObject } from "@substrate/contracts/harness-runtime";

import { securityEvent } from "../security/events";
import { ServiceError } from "../service-result";
import { ratePolicies } from "./policies";
import type { RateLimiter, RatePolicy } from "./types";

export async function admit(
  limiter: RateLimiter,
  policy: RatePolicy,
  subject: readonly string[],
  cost = 1,
) {
  const decision = await limiter.consume(policy, subject, cost);
  if (!decision.allowed) {
    securityEvent({
      event: "rate_limit.denied",
      outcome: "denied",
      reason: "quota_exceeded",
      policy: policy.name,
    });
    throw new ServiceError(
      "RATE_LIMITED",
      "Too many requests. Try again shortly.",
      undefined,
      Math.max(1, decision.retryAfterSeconds),
    );
  }
}

export async function admitTool(
  limiter: RateLimiter,
  userId: string,
  tool: ServerToolName,
  input: JsonObject,
) {
  const definition = mcpTools[tool];
  const parsed = definition.input.parse(input);
  // Bound batch work, not only envelopes. The largest top-level list sets the item count;
  // scalar calls still cost one. Use the validated input so unknown fields cannot set cost.
  const cost = Math.max(
    1,
    ...Object.values(parsed)
      .filter(Array.isArray)
      .map((items) => items.length),
  );
  await admit(
    limiter,
    definition.readOnly ? ratePolicies.toolReads : ratePolicies.toolWrites,
    [userId],
    cost,
  );
}
