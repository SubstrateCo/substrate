import type { CrmTimelineMode, DealOutcome } from "@substrate/contracts/crm/input";
import { type ApiInput, readResult } from "@substrate/contracts/http-result";

import { api, get, jsonRequest } from "../client";
import type { RecordListInput } from "../records/input";

export const listDeals = ({
  data,
  signal,
}: ApiInput<RecordListInput & { outcome?: DealOutcome }>) =>
  readResult(api.crm.deals.$get({ query: { ...data, limit: "100" } }, { init: { signal } }));
export const getBoardDeals = get(api.crm.board.$get);
export const getDeal = get(api.crm.deal.$get);
export const getPipeline = get(api.crm.pipeline.$get);
export const getOwnedDeals = get(api.crm["owned-deals"].$get);
export const getFollowUps = get(api.crm["follow-ups"].$get);
export const getCrmSettings = get(api.crm.settings.$get);
export const getCrmTimeline = ({
  data,
  signal,
}: ApiInput<{
  organizationId: string;
  entityId: string;
  mode: CrmTimelineMode;
  beforeOccurredAt?: string;
  beforeEntityId?: string;
}>) => readResult(api.crm.timeline.$get({ query: { ...data, limit: "50" } }, { init: { signal } }));
export const mutateCrm = jsonRequest(api.crm.mutations.$post);
