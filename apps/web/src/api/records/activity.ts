import type { ActivityCursor, ActivityPage } from "@substrate/contracts/activity";
import { type ApiInput, readResult } from "@substrate/contracts/http-result";

import { api } from "../client";

/** Any record's activity. The server checks the record's access and apps. */
export const getActivity = ({
  data,
  signal,
}: ApiInput<{
  organizationId: string;
  entityId: string;
  before?: ActivityCursor | null;
}>): Promise<ActivityPage> => {
  const query = {
    organizationId: data.organizationId,
    entityId: data.entityId,
    limit: "20",
    beforeCreatedAt: data.before?.createdAt,
    beforeId: data.before?.id,
  };
  return readResult(api.context.activity.$get({ query }, { init: { signal } }));
};
