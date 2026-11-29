import { type ApiInput, readResult } from "@substrate/contracts/http-result";

import { api } from "../client";

export const getCrmPeople = ({ data, signal }: ApiInput<{ organizationId: string }>) =>
  readResult(api.crm.people.$get({ query: data }, { init: { signal } }));

export const getCrmGrants = ({
  data,
  signal,
}: ApiInput<{ organizationId: string; entityId: string }>) =>
  readResult(api.crm.grants.$get({ query: data }, { init: { signal } }));
