import type { RecordActivityCursor, RecordActivityPage } from "@substrate/contracts/activity";
import { type ApiInput, readResult } from "@substrate/contracts/http-result";

import { api } from "../client";

/** A contact's activity is core; account and deal activity belongs to the CRM app. */
export const getRecordActivity = ({
  data,
  signal,
}: ApiInput<{
  organizationId: string;
  entityId: string;
  contact: boolean;
  before?: RecordActivityCursor | null;
}>): Promise<RecordActivityPage> => {
  const query = {
    organizationId: data.organizationId,
    entityId: data.entityId,
    limit: "20",
    beforeCreatedAt: data.before?.createdAt,
    beforeId: data.before?.id,
  };
  const route = data.contact ? api.contacts.activity : api.crm.activity;
  return readResult(route.$get({ query }, { init: { signal } }));
};
