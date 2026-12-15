import type { AccessDecision } from "@substrate/contracts/attention";
import { readResult } from "@substrate/contracts/http-result";

import { api } from "./client";

export const getAttention = (signal: AbortSignal) =>
  readResult(api.attention.$get({}, { init: { signal } }));

export const getFocus = (organizationId: string, signal: AbortSignal) =>
  readResult(api.attention.focus.$get({ query: { organizationId } }, { init: { signal } }));

export const decideAccessRequest = (input: {
  organizationId: string;
  accessRequestId: string;
  decision: AccessDecision;
}) => readResult(api.attention["access-requests"].decide.$post({ json: input }));
